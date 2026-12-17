#!/bin/bash
# バックアップのサーバー外への複製（Amazon S3、#464）
#
# backup-db.sh が最後に呼ぶ。同じ回（同じ時刻印）の EC DB・画像・Designer DB を
#   s3://<バケット>/<接頭辞>/<時刻印>/<ファイル名>
# に置き、すべて揃ったことを S3 の一覧で確かめてから完了記録 _COMPLETE.txt を置く。
# 完了記録のない時刻印は「途中までしか送れなかった回」で、復元には使わない。
#
# - S3 の設定（リポジトリ直下 .env の OFFSITE_S3_BUCKET）がなければ何もせず 0 で終わる
# - 上書きしない: すべての書き込みに --if-none-match "*" を付ける（バケットポリシーでも強制する）。
#   同じキーがすでにあれば（同じ回の再実行）送り済みとして扱う
# - サーバー内のバックアップは消さない・変えない（失敗しても残る）
# - アクセスキーはコマンドライン・ログに出さない（docker には変数名だけを渡す）
# - 結果は $BACKUP_DIR/.offsite-status に残し、monitor.sh が --monitor で読む（AWS には問い合わせない）
#
# 使い方:
#   offsite-backup.sh <時刻印>      # 例: 20261217_040001。backup-db.sh から呼ばれる
#   offsite-backup.sh --monitor    # 監視用。問題があれば1行ずつ出して 1、なければ 0（未設定なら 0）
#   offsite-backup.sh --latest     # S3 の最新の完了記録を一覧で確かめる（手動の確認用）
#
# 設定（リポジトリ直下 .env。環境変数があればそちらを優先）:
#   OFFSITE_S3_BUCKET               バケット名（未設定なら無効）
#   OFFSITE_S3_PREFIX               接頭辞（既定 kaza-love）
#   OFFSITE_AWS_REGION              リージョン（既定 ap-northeast-1）
#   OFFSITE_AWS_ACCESS_KEY_ID       追加と一覧だけを許可した IAM ユーザーのキー
#   OFFSITE_AWS_SECRET_ACCESS_KEY
#   MONITOR_OFFSITE_MAX_HOURS       最後に送れた回の許容経過時間（既定 26、0 で監視しない）

set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
ROOT_ENV_FILE="${ROOT_ENV_FILE:-$PROJECT_DIR/.env}"
BACKUP_DIR="${BACKUP_DIR:-$PROJECT_DIR/backups}"
BACKUP_UPLOADS="${BACKUP_UPLOADS:-1}"
BACKUP_DESIGNER="${BACKUP_DESIGNER:-1}"
STATUS_FILE="$BACKUP_DIR/.offsite-status"
# AWS CLI のイメージは版を固定する（上げるときは --if-none-match に対応した v2 であることを確かめる）
OFFSITE_AWS_CLI_IMAGE="${OFFSITE_AWS_CLI_IMAGE:-amazon/aws-cli:2.44.2}"
# テストで docker の代わりを差し込むため（実際の AWS には接続しない）
OFFSITE_DOCKER="${OFFSITE_DOCKER:-docker}"
MARKER_NAME="_COMPLETE.txt"

# shellcheck source=scripts/lib/notify-config.sh
. "$SCRIPT_DIR/lib/notify-config.sh"

env_or_file() { # 変数名 → 環境変数、なければ .env の値
  local name="$1"
  if [ -n "${!name:-}" ]; then printf '%s' "${!name}"; else read_root_env "$ROOT_ENV_FILE" "$name"; fi
}

BUCKET="$(env_or_file OFFSITE_S3_BUCKET)"
PREFIX="$(env_or_file OFFSITE_S3_PREFIX)"; PREFIX="${PREFIX:-kaza-love}"; PREFIX="${PREFIX%/}"
REGION="$(env_or_file OFFSITE_AWS_REGION)"; REGION="${REGION:-ap-northeast-1}"
MAX_HOURS="$(env_or_file MONITOR_OFFSITE_MAX_HOURS)"; MAX_HOURS="${MAX_HOURS:-26}"

log() { echo "[offsite] $*"; }
err() { echo "[offsite] $*" >&2; }

validate_config() {
  if ! printf '%s' "$BUCKET" | grep -qE '^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$'; then
    err "OFFSITE_S3_BUCKET が不正です: '$BUCKET'"; return 1
  fi
  # 「.」「..」だけの区切りは、バケット内の別の場所を指せるので受け付けない
  if ! printf '%s' "$PREFIX" | grep -qE '^[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*$' \
      || printf '/%s/' "$PREFIX" | grep -qE '/\.{1,2}/'; then
    err "OFFSITE_S3_PREFIX が不正です: '$PREFIX'"; return 1
  fi
  if ! printf '%s' "$REGION" | grep -qE '^[a-z]{2}(-[a-z]+)+-[0-9]$'; then
    err "OFFSITE_AWS_REGION が不正です: '$REGION'"; return 1
  fi
  if [ -z "$(env_or_file OFFSITE_AWS_ACCESS_KEY_ID)" ] || [ -z "$(env_or_file OFFSITE_AWS_SECRET_ACCESS_KEY)" ]; then
    err "OFFSITE_AWS_ACCESS_KEY_ID / OFFSITE_AWS_SECRET_ACCESS_KEY が未設定です"; return 1
  fi
}

# AWS CLI をコンテナで動かす。/data にバックアップ（読み取り専用）、/work に作業ファイルを見せる。
# キーは環境変数として渡し、docker の引数には変数名だけを書く（ps・ログに値が出ない）。
aws_cli() {
  AWS_ACCESS_KEY_ID="$(env_or_file OFFSITE_AWS_ACCESS_KEY_ID)" \
  AWS_SECRET_ACCESS_KEY="$(env_or_file OFFSITE_AWS_SECRET_ACCESS_KEY)" \
  AWS_DEFAULT_REGION="$REGION" \
    "$OFFSITE_DOCKER" run --rm \
      -e AWS_ACCESS_KEY_ID -e AWS_SECRET_ACCESS_KEY -e AWS_DEFAULT_REGION \
      -v "$BACKUP_DIR:/data:ro" -v "$WORK_DIR:/work:ro" \
      "$OFFSITE_AWS_CLI_IMAGE" "$@"
}

write_status() { # status run detail
  local tmp="$STATUS_FILE.tmp"
  {
    echo "status=$1"
    echo "run=$2"
    echo "time=$(date +%s)"
    echo "detail=$3"
  } > "$tmp" && mv "$tmp" "$STATUS_FILE"
}

# 1ファイルを上書きせずに置く。0=置いた/同じ回で置き済み、1=失敗
put_new_object() { # ローカルパス(コンテナ内) キー
  local body="$1" key="$2" out
  if out="$(aws_cli s3api put-object --bucket "$BUCKET" --key "$key" --body "$body" \
        --if-none-match '*' --server-side-encryption AES256 --checksum-algorithm SHA256 \
        --output text --query ETag 2>&1)"; then
    log "送信: $key"
    return 0
  fi
  if printf '%s' "$out" | grep -q 'PreconditionFailed'; then
    log "送信済み（同じキーがあるため上書きしない）: $key"
    return 0
  fi
  err "送信に失敗: $key: $(printf '%s' "$out" | tail -n 3 | tr '\n' ' ')"
  return 1
}

# 指定した接頭辞の下の「キー<TAB>サイズ」を出す
list_objects() {
  aws_cli s3api list-objects-v2 --bucket "$BUCKET" --prefix "$1" \
    --query 'Contents[].[Key,Size]' --output text
}

upload_run() {
  local ts="$1" run_prefix f name size
  local -a files=() missing=()
  run_prefix="$PREFIX/$ts"

  # この回で作られているはずのファイル
  mapfile -t files < <(find "$BACKUP_DIR" -maxdepth 1 -type f -size +0 -name "ec_*_${ts}.sql.gz" -printf '%f\n')
  [ "${#files[@]}" -gt 0 ] || missing+=("ec_*_${ts}.sql.gz")
  if [ "$BACKUP_UPLOADS" != "0" ]; then
    if [ -s "$BACKUP_DIR/uploads_${ts}.tar.gz" ]; then files+=("uploads_${ts}.tar.gz"); else missing+=("uploads_${ts}.tar.gz"); fi
  fi
  if [ "$BACKUP_DESIGNER" != "0" ]; then
    local before="${#files[@]}"
    mapfile -t -O "${#files[@]}" files < <(find "$BACKUP_DIR" -maxdepth 1 -type f -size +0 -name "designer_*_${ts}.sql.gz" -printf '%f\n')
    [ "${#files[@]}" -gt "$before" ] || missing+=("designer_*_${ts}.sql.gz")
  fi

  local failed=0
  # 揃っていない回でも、ある分は送っておく（完了記録は置かないので、復元の対象にはならない）
  for name in "${files[@]}"; do
    put_new_object "/data/$name" "$run_prefix/$name" || failed=1
  done

  if [ "${#missing[@]}" -gt 0 ]; then
    write_status fail "$ts" "サーバー内のバックアップが揃っていない: ${missing[*]}"
    err "サーバー内のバックアップが揃っていないため完了にしません: ${missing[*]}"
    return 1
  fi
  if [ "$failed" -ne 0 ]; then
    write_status fail "$ts" "S3 への送信に失敗したファイルがある"
    return 1
  fi

  # S3 の一覧で、すべてのファイルが同じサイズで揃ったことを確かめる
  local listing
  if ! listing="$(list_objects "$run_prefix/" 2>&1)"; then
    write_status fail "$ts" "S3 の一覧を取得できない"
    err "S3 の一覧を取得できません: $(printf '%s' "$listing" | tail -n 3 | tr '\n' ' ')"
    return 1
  fi
  for name in "${files[@]}"; do
    size="$(stat -c %s "$BACKUP_DIR/$name")"
    if ! printf '%s\n' "$listing" | awk -F'\t' -v k="$run_prefix/$name" -v s="$size" '$1==k && $2==s {found=1} END {exit !found}'; then
      write_status fail "$ts" "S3 上の $name が見つからないかサイズが違う"
      err "S3 上の $name が見つからないかサイズが違います（期待 ${size} バイト）"
      return 1
    fi
  done

  # 完了記録（SHA-256・サイズ・名前）。最後に置く
  {
    echo "# kaza-love backup $ts"
    for name in "${files[@]}"; do
      f="$BACKUP_DIR/$name"
      printf '%s  %s  %s\n' "$(sha256sum "$f" | cut -d' ' -f1)" "$(stat -c %s "$f")" "$name"
    done
  } > "$WORK_DIR/$MARKER_NAME"
  if ! put_new_object "/work/$MARKER_NAME" "$run_prefix/$MARKER_NAME"; then
    write_status fail "$ts" "完了記録を置けない"
    return 1
  fi

  write_status ok "$ts" "${#files[@]} ファイル"
  log "完了: s3://$BUCKET/$run_prefix/ (${#files[@]} ファイル + $MARKER_NAME)"
}

# 監視: ローカルの状態ファイルだけを見る（5分ごとに AWS へ問い合わせない）
monitor_check() {
  [ -n "$BUCKET" ] || return 0
  [ "$MAX_HOURS" != "0" ] || return 0
  # 数字でない閾値で比較が失敗し、通知が黙って止まらないようにする
  if ! [[ "$MAX_HOURS" =~ ^[0-9]+$ ]]; then
    echo "MONITOR_OFFSITE_MAX_HOURS が不正です: '$MAX_HOURS'"
    return 1
  fi
  if [ ! -f "$STATUS_FILE" ]; then
    echo "S3 への転送記録がない ($STATUS_FILE)"
    return 1
  fi
  local status run time detail
  status="$(grep -m1 '^status=' "$STATUS_FILE" | cut -d= -f2-)"
  run="$(grep -m1 '^run=' "$STATUS_FILE" | cut -d= -f2-)"
  time="$(grep -m1 '^time=' "$STATUS_FILE" | cut -d= -f2-)"
  detail="$(grep -m1 '^detail=' "$STATUS_FILE" | cut -d= -f2-)"
  if [ "$status" != "ok" ]; then
    echo "S3 への転送に失敗 (回 ${run:-?}: ${detail:-不明})"
    return 1
  fi
  if ! [[ "${time:-}" =~ ^[0-9]+$ ]]; then
    echo "S3 への転送記録が読めない ($STATUS_FILE)"
    return 1
  fi
  local age_h=$(( ($(date +%s) - time) / 3600 ))
  if [ "$age_h" -ge "$MAX_HOURS" ]; then
    echo "S3 へ最後に送れたのが ${age_h} 時間前 (回 $run, 閾値 ${MAX_HOURS} 時間)"
    return 1
  fi
  return 0
}

latest_check() {
  local listing latest
  if ! listing="$(list_objects "$PREFIX/" 2>&1)"; then
    err "S3 の一覧を取得できません: $(printf '%s' "$listing" | tail -n 3 | tr '\n' ' ')"
    return 1
  fi
  latest="$(printf '%s\n' "$listing" | awk -F'\t' '$1 ~ /\/_COMPLETE\.txt$/ {print $1}' | sort | tail -n1)"
  if [ -z "$latest" ]; then
    err "S3 に完了した回がありません (s3://$BUCKET/$PREFIX/)"
    return 1
  fi
  log "最新の完了した回: s3://$BUCKET/${latest%/"$MARKER_NAME"}/"
  printf '%s\n' "$listing" | awk -F'\t' -v p="${latest%"$MARKER_NAME"}" 'index($1, p)==1 {printf "  %s  %s バイト\n", substr($1, length(p)+1), $2}'
}

case "${1:-}" in
  --monitor)
    monitor_check
    exit $?
    ;;
  --latest)
    [ -n "$BUCKET" ] || { log "OFFSITE_S3_BUCKET が未設定です"; exit 0; }
    validate_config || exit 2
    WORK_DIR="$(mktemp -d)"; trap 'rm -rf "$WORK_DIR"' EXIT
    latest_check
    exit $?
    ;;
  "")
    err "使い方: $0 <時刻印> | --monitor | --latest"
    exit 2
    ;;
esac

TS="$1"
if ! [[ "$TS" =~ ^[0-9]{8}_[0-9]{6}$ ]]; then
  err "時刻印が不正です: '$TS'"
  exit 2
fi
if [ -z "$BUCKET" ]; then
  log "OFFSITE_S3_BUCKET が未設定のため、S3 への複製はしません"
  exit 0
fi
if ! validate_config; then
  write_status fail "$TS" "S3 の設定が不正"
  exit 1
fi

WORK_DIR="$(mktemp -d)"
trap 'rm -rf "$WORK_DIR"' EXIT
upload_run "$TS"
