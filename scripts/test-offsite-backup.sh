#!/bin/bash
# offsite-backup.sh のテスト（#464）。実際の AWS には接続しない。
# docker の代わりに、S3 を一時ディレクトリで真似る偽物（fake_docker）を差し込む。
# check の条件は eval で評価するため、シングルクォートの中の変数はその時点で展開される
# shellcheck disable=SC2016,SC2034
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
TARGET="$SCRIPT_DIR/offsite-backup.sh"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

pass=0
fail=0
ok() { echo "ok - $1"; pass=$((pass + 1)); }
ng() { echo "NOT OK - $1"; fail=$((fail + 1)); }
check() { if eval "$2"; then ok "$1"; else ng "$1"; fi; }

TS="20261217_040001"
SECRET="test-secret-DO-NOT-LOG-9f8e7d"
KEY_ID="AKIATESTKEY000000000"

# --- 偽の docker（aws s3api put-object / list-objects-v2 だけを真似る） ---
cat > "$TMP/fake_docker" <<'FAKE'
#!/usr/bin/env bash
# 呼び出しを記録する。値ではなく、キーが環境変数で渡ったかだけを記録する
printf '%s\n' "$*" >> "$FAKE_S3/calls.log"
[ -n "${AWS_SECRET_ACCESS_KEY:-}" ] && echo "env-secret-present" >> "$FAKE_S3/env.log"
declare -A mounts=()
image="" args=()
shift # run
while [ $# -gt 0 ]; do
  case "$1" in
    --rm) shift ;;
    -e) shift 2 ;;
    -v) IFS=: read -r host ctr _ <<< "$2"; mounts[$ctr]="$host"; shift 2 ;;
    *) image="$1"; shift; args=("$@"); break ;;
  esac
done
echo "$image" > "$FAKE_S3/image"
set -- "${args[@]}"
op="$1 $2"; shift 2
bucket="" key="" body="" prefix="" inm=""
while [ $# -gt 0 ]; do
  case "$1" in
    --bucket) bucket="$2"; shift 2 ;;
    --key) key="$2"; shift 2 ;;
    --body) body="$2"; shift 2 ;;
    --prefix) prefix="$2"; shift 2 ;;
    --if-none-match) inm="$2"; shift 2 ;;
    *) shift ;;
  esac
done
store="$FAKE_S3/$bucket"
case "$op" in
  "s3api put-object")
    if [ -n "${FAKE_FAIL_KEY:-}" ] && [[ "$key" == *"$FAKE_FAIL_KEY"* ]]; then
      echo "An error occurred (AccessDenied) when calling the PutObject operation" >&2; exit 254
    fi
    if [ "$inm" = "*" ] && [ -e "$store/$key" ]; then
      echo "An error occurred (PreconditionFailed) when calling the PutObject operation: At least one of the pre-conditions you specified did not hold" >&2; exit 254
    fi
    ctr_dir="/${body#/}"; ctr_dir="/${ctr_dir#/}"; ctr_dir="${ctr_dir%/*}"
    src="${mounts[$ctr_dir]}/${body##*/}"
    mkdir -p "$(dirname "$store/$key")"
    cp "$src" "$store/$key"
    echo '"etag"'
    ;;
  "s3api list-objects-v2")
    [ "${FAKE_LIST_FAIL:-0}" = "1" ] && { echo "An error occurred (AccessDenied)" >&2; exit 254; }
    [ -d "$store" ] || exit 0
    (cd "$store" && find . -type f | sed 's|^\./||' | sort) | while read -r k; do
      [[ "$k" == "$prefix"* ]] || continue
      size="$(stat -c %s "$store/$k")"
      [ "${FAKE_LIST_SHRINK:-0}" = "1" ] && size=$((size - 1))
      printf '%s\t%s\n' "$k" "$size"
    done
    ;;
  *) echo "unexpected: $op" >&2; exit 1 ;;
esac
FAKE
chmod +x "$TMP/fake_docker"

# テストごとに作り直す
setup() {
  rm -rf "$TMP/case"; mkdir -p "$TMP/case/backups" "$TMP/case/s3"
  BACKUPS="$TMP/case/backups"
  export FAKE_S3="$TMP/case/s3"
  head -c 2000 /dev/urandom > "$BACKUPS/ec_app_db_${TS}.sql.gz"
  head -c 3000 /dev/urandom > "$BACKUPS/uploads_${TS}.tar.gz"
  head -c 4000 /dev/urandom > "$BACKUPS/designer_kazalove_${TS}.sql.gz"
  : > "$TMP/case/.env"
  unset FAKE_FAIL_KEY FAKE_LIST_FAIL FAKE_LIST_SHRINK
}
configure() {
  cat > "$TMP/case/.env" <<EOF
OFFSITE_S3_BUCKET=kaza-love-backup-test
OFFSITE_AWS_ACCESS_KEY_ID=$KEY_ID
OFFSITE_AWS_SECRET_ACCESS_KEY=$SECRET
EOF
}
run() { # 引数をそのまま渡し、出力を $TMP/case/out に残す
  env -u OFFSITE_S3_BUCKET ROOT_ENV_FILE="$TMP/case/.env" BACKUP_DIR="$BACKUPS" OFFSITE_DOCKER="$TMP/fake_docker" \
    bash "$TARGET" "$@" > "$TMP/case/out" 2>&1
}
obj() { echo "$FAKE_S3/kaza-love-backup-test/kaza-love/$TS/$1"; }
status_of() { grep -m1 '^status=' "$BACKUPS/.offsite-status" 2>/dev/null | cut -d= -f2; }

# 1. 未設定なら何もしない
setup
run "$TS"; rc=$?
check "未設定なら 0 で終わる" '[ "$rc" -eq 0 ]'
check "未設定なら docker を呼ばない" '[ ! -f "$FAKE_S3/calls.log" ]'
check "未設定なら状態ファイルを作らない" '[ ! -f "$BACKUPS/.offsite-status" ]'
run --monitor; rc=$?
check "未設定なら監視も問題なし" '[ "$rc" -eq 0 ] && [ ! -s "$TMP/case/out" ]'

# 2. すべて送れた
setup; configure
run "$TS"; rc=$?
check "送信成功で 0" '[ "$rc" -eq 0 ]'
check "3ファイルが同じ内容で置かれる" 'cmp -s "$BACKUPS/ec_app_db_${TS}.sql.gz" "$(obj ec_app_db_${TS}.sql.gz)" && cmp -s "$BACKUPS/uploads_${TS}.tar.gz" "$(obj uploads_${TS}.tar.gz)" && cmp -s "$BACKUPS/designer_kazalove_${TS}.sql.gz" "$(obj designer_kazalove_${TS}.sql.gz)"'
check "完了記録に3ファイルの SHA-256 とサイズがある" '[ "$(grep -c "_${TS}\." "$(obj _COMPLETE.txt)")" -eq 3 ] && grep -q "$(sha256sum "$BACKUPS/uploads_${TS}.tar.gz" | cut -d" " -f1)  3000  uploads_${TS}.tar.gz" "$(obj _COMPLETE.txt)"'
check "完了記録は最後に置く" 'grep "put-object" "$FAKE_S3/calls.log" | tail -n1 | grep -q "_COMPLETE.txt"'
check "すべての書き込みに --if-none-match * と暗号化を付ける" '! grep "put-object" "$FAKE_S3/calls.log" | grep -v -- "--if-none-match \* --server-side-encryption AES256" | grep -q .'
check "完了記録の前に S3 の一覧で確かめる" 'grep -n "" "$FAKE_S3/calls.log" | grep -B1 "_COMPLETE.txt" | head -n1 | grep -q "list-objects-v2"'
check "AWS CLI のイメージは版を固定している" 'grep -qE "^amazon/aws-cli:[0-9]+\.[0-9]+\.[0-9]+$" "$FAKE_S3/image"'
check "キーは環境変数で渡し、引数に値を書かない" 'grep -q env-secret-present "$FAKE_S3/env.log" && ! grep -q "$SECRET" "$FAKE_S3/calls.log" && ! grep -q "$KEY_ID" "$FAKE_S3/calls.log"'
check "ログにキーを出さない" '! grep -q "$SECRET" "$TMP/case/out" && ! grep -q "$KEY_ID" "$TMP/case/out"'
check "状態は ok" '[ "$(status_of)" = ok ]'
run --monitor; rc=$?
check "送れた直後の監視は問題なし" '[ "$rc" -eq 0 ]'

# 3. 同じ回の再実行は上書きせず、送り済みとして扱う
echo "changed" >> "$(obj uploads_${TS}.tar.gz)"
cp "$(obj uploads_${TS}.tar.gz)" "$TMP/case/remote_before"
run "$TS"; rc=$?
check "再実行で既存のオブジェクトを上書きしない" 'cmp -s "$TMP/case/remote_before" "$(obj uploads_${TS}.tar.gz)"'
check "S3 側だけ中身が変わっていたら、再実行は一覧のサイズ違いで失敗にする" '[ "$rc" -ne 0 ] && [ "$(status_of)" = fail ]'

setup; configure
run "$TS" >/dev/null; run "$TS"; rc=$?
check "同じ内容の再実行は 0（PreconditionFailed を送り済みとして扱う）" '[ "$rc" -eq 0 ] && grep -q "上書きしない" "$TMP/case/out"'

# 4. 1ファイルの送信に失敗
setup; configure
FAKE_FAIL_KEY="designer_" run "$TS"; rc=$?
check "送信失敗で 1" '[ "$rc" -eq 1 ]'
check "送信に失敗した回には完了記録を置かない" '[ ! -e "$(obj _COMPLETE.txt)" ]'
check "送信に失敗してもサーバー内のバックアップは残る" '[ -s "$BACKUPS/designer_kazalove_${TS}.sql.gz" ] && [ -s "$BACKUPS/ec_app_db_${TS}.sql.gz" ]'
check "状態は fail" '[ "$(status_of)" = fail ]'
run --monitor; rc=$?
check "失敗は監視が拾う" '[ "$rc" -eq 1 ] && grep -q "S3 への転送に失敗" "$TMP/case/out"'

# 5. サーバー内の回が揃っていない（Designer の dump が失敗した）
setup; configure
rm "$BACKUPS/designer_kazalove_${TS}.sql.gz"
run "$TS"; rc=$?
check "揃っていない回は 1" '[ "$rc" -eq 1 ]'
check "揃っていない回でも、ある分は送る" '[ -e "$(obj ec_app_db_${TS}.sql.gz)" ]'
check "揃っていない回には完了記録を置かない" '[ ! -e "$(obj _COMPLETE.txt)" ]'
setup; configure
rm "$BACKUPS/designer_kazalove_${TS}.sql.gz"
BACKUP_DESIGNER=0 run "$TS"; rc=$?
check "BACKUP_DESIGNER=0 なら Designer なしで完了" '[ "$rc" -eq 0 ] && [ -e "$(obj _COMPLETE.txt)" ]'

# 6. S3 の一覧で確かめられない
setup; configure
FAKE_LIST_SHRINK=1 run "$TS"; rc=$?
check "S3 上のサイズが違えば完了にしない" '[ "$rc" -eq 1 ] && [ ! -e "$(obj _COMPLETE.txt)" ]'
setup; configure
FAKE_LIST_FAIL=1 run "$TS"; rc=$?
check "S3 の一覧が取れなければ完了にしない" '[ "$rc" -eq 1 ] && [ ! -e "$(obj _COMPLETE.txt)" ]'

# 7. 監視: 記録がない・古い
setup; configure
run --monitor; rc=$?
check "設定済みで記録がなければ通知" '[ "$rc" -eq 1 ] && grep -q "転送記録がない" "$TMP/case/out"'
printf 'status=ok\nrun=%s\ntime=%s\ndetail=3 ファイル\n' "$TS" "$(( $(date +%s) - 27 * 3600 ))" > "$BACKUPS/.offsite-status"
run --monitor; rc=$?
check "最後に送れたのが 26 時間より前なら通知" '[ "$rc" -eq 1 ] && grep -q "27 時間前" "$TMP/case/out"'
MONITOR_OFFSITE_MAX_HOURS=0 run --monitor; rc=$?
check "MONITOR_OFFSITE_MAX_HOURS=0 なら監視しない" '[ "$rc" -eq 0 ]'
MONITOR_OFFSITE_MAX_HOURS=abc run --monitor; rc=$?
check "閾値が数字でなければ黙らずに通知" '[ "$rc" -eq 1 ] && grep -q "MONITOR_OFFSITE_MAX_HOURS が不正" "$TMP/case/out"'

# 8. 設定の検証
setup; configure
for bad in "../evil" "a/./b" "a//b" "/abs"; do
  configure; echo "OFFSITE_S3_PREFIX=$bad" >> "$TMP/case/.env"
  run "$TS"; rc=$?
  check "不正な接頭辞 $bad は送らずに失敗" '[ "$rc" -eq 1 ] && [ ! -f "$FAKE_S3/calls.log" ]'
done
setup; configure
run "bad-ts"; rc=$?
check "時刻印が不正なら 2" '[ "$rc" -eq 2 ]'

# 9. --latest は最新の完了した回を示す
setup; configure
run "$TS" >/dev/null
run --latest; rc=$?
check "--latest は最新の完了した回と中身を出す" '[ "$rc" -eq 0 ] && grep -q "kaza-love/$TS/" "$TMP/case/out" && grep -q "uploads_${TS}.tar.gz  3000" "$TMP/case/out"'

echo
if [ "$fail" -eq 0 ]; then echo "all ok ($pass)"; else echo "$fail failed ($pass passed)"; exit 1; fi
