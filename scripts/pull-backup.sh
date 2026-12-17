#!/usr/bin/env bash
# 本番のバックアップを手元のパソコンへ取りに行く（#464）。
#
# サーバーが壊れたり契約が止まったりしても戻せるよう、backup-db.sh が作った
#   ec_<DB名>_<時刻>.sql.gz / uploads_<時刻>.tar.gz / designer_<DB名>_<時刻>.sql.gz
# を手元へ写す。手元の ssh 設定（既定は Host setaHP-main）で接続するので、サーバーに外部の鍵は置かない。
#
# - サーバーでは読むだけ。書くのは「取り込めた記録」（backups/.pull-status）1つで、
#   monitor.sh がこれを見て、取り込みが長く止まったら通知する（MONITOR_PULL_MAX_HOURS、既定 168 時間）
# - 書き込み中のファイルを避けるため、更新から PULL_SETTLE_MIN 分（既定 10）たったものだけを取る
# - 1ファイルずつ一時ファイルに受け、サイズと SHA-256 がサーバーと一致した時だけ正式な名前にする
# - 手元では PULL_KEEP_DAYS 日（既定 30）を過ぎたものを消す。種類ごとに新しい PULL_MIN_KEEP 件（既定 3）は残す
#
# 使い方（Git Bash など）:
#   bash scripts/pull-backup.sh
# 毎日の自動実行は scripts/windows/register-pull-backup.ps1 で Windows のタスクに登録する。
#
# 終了コード: 0 = 取り込みに成功（新しいものがなかった場合を含む）、1 = 失敗あり、2 = 設定の誤り

set -uo pipefail

HOST="${PULL_HOST:-setaHP-main}"
REMOTE_DIR="${PULL_REMOTE_DIR:-seta-hp/backups}"   # ssh 先のホームからの相対パス
DEST="${PULL_DEST:-$HOME/seta-hp-backups}"
KEEP_DAYS="${PULL_KEEP_DAYS:-30}"
MIN_KEEP="${PULL_MIN_KEEP:-3}"
SETTLE_MIN="${PULL_SETTLE_MIN:-10}"
SSH="${PULL_SSH:-ssh}"                             # テストで差し替える

NAME_RE='^((ec|designer)_[A-Za-z0-9_-]+_[0-9]{8}_[0-9]{6}\.sql\.gz|uploads_[0-9]{8}_[0-9]{6}\.tar\.gz)$'

usage_error() { echo "pull-backup: $*" >&2; exit 2; }

for pair in "PULL_KEEP_DAYS:$KEEP_DAYS" "PULL_MIN_KEEP:$MIN_KEEP" "PULL_SETTLE_MIN:$SETTLE_MIN"; do
  [[ "${pair#*:}" =~ ^[0-9]+$ ]] || usage_error "${pair%%:*} は0以上の整数で指定してください: ${pair#*:}"
done
# リモートのコマンドに埋め込むので、引用符や空白、.. を含むパスは受け付けない
if ! [[ "$REMOTE_DIR" =~ ^[A-Za-z0-9._/-]+$ ]] || [[ "$REMOTE_DIR" == -* ]] \
    || printf '/%s/' "$REMOTE_DIR" | grep -qE '/\.\.?/'; then
  usage_error "PULL_REMOTE_DIR が不正です: $REMOTE_DIR"
fi
[[ "$HOST" =~ ^[A-Za-z0-9._@-]+$ ]] && [[ "$HOST" != -* ]] || usage_error "PULL_HOST が不正です: $HOST"

mkdir -p "$DEST" || usage_error "保存先を作れません: $DEST"
LOG="$DEST/pull.log"
log() { printf '[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*" | tee -a "$LOG"; }

# ループの中で呼ぶので、標準入力（一覧）を ssh に読ませない
rsh() { "$SSH" -o BatchMode=yes -o ConnectTimeout=20 -o LogLevel=ERROR "$HOST" "$@" < /dev/null; }

# 二重起動を防ぐ（6時間より古いロックは前回の異常終了の残りとみなす）
LOCK="$DEST/.pull.lock"
if ! mkdir "$LOCK" 2>/dev/null; then
  if [ -n "$(find "$LOCK" -maxdepth 0 -mmin +360 2>/dev/null)" ]; then
    rmdir "$LOCK" 2>/dev/null; mkdir "$LOCK" 2>/dev/null || { log "ロックを取れません: $LOCK"; exit 1; }
  else
    log "別の取り込みが実行中です（$LOCK）。終了します。"
    exit 1
  fi
fi
trap 'rm -f "$DEST"/.*.part 2>/dev/null; rmdir "$LOCK" 2>/dev/null' EXIT

name_ts() { grep -oE '[0-9]{8}_[0-9]{6}' <<< "$1" | tail -n1; }
cutoff="$(date -d "-$KEEP_DAYS days" +%Y%m%d)" || usage_error "date -d が使えません"

log "取り込み開始: $HOST:$REMOTE_DIR → $DEST"

if ! listing="$(rsh "cd -- '$REMOTE_DIR' && find . -maxdepth 1 -type f -mmin +$SETTLE_MIN -printf '%s %f\n'")"; then
  log "失敗: サーバーのバックアップ一覧を取れません（$HOST）"
  exit 1
fi

fetched=0 present=0 errors=0
while read -r size name; do
  [ -n "${name:-}" ] || continue
  [[ "$name" =~ $NAME_RE ]] || continue
  [[ "$size" =~ ^[0-9]+$ ]] || continue
  ts="$(name_ts "$name")"
  [[ "${ts%_*}" < "$cutoff" ]] && continue          # 手元でもすぐ消す古さのものは取らない
  dest_file="$DEST/$name"
  if [ -f "$dest_file" ] && [ "$(wc -c < "$dest_file" | tr -d ' ')" = "$size" ]; then
    present=$((present + 1))
    continue
  fi

  tmp="$DEST/.$name.part"
  if ! rsh "cat -- '$REMOTE_DIR/$name'" > "$tmp"; then
    log "失敗: $name を受け取れません"; rm -f -- "$tmp"; errors=$((errors + 1)); continue
  fi
  got="$(wc -c < "$tmp" | tr -d ' ')"
  if [ "$got" != "$size" ]; then
    log "失敗: $name のサイズが合いません（サーバー $size / 手元 $got）"; rm -f -- "$tmp"; errors=$((errors + 1)); continue
  fi
  remote_sum="$(rsh "sha256sum -- '$REMOTE_DIR/$name'" | awk '{print $1}')"
  local_sum="$(sha256sum "$tmp" | awk '{print $1}')"
  if [ -z "$remote_sum" ] || [ "$remote_sum" != "$local_sum" ]; then
    log "失敗: $name の SHA-256 が合いません"; rm -f -- "$tmp"; errors=$((errors + 1)); continue
  fi
  mv -f -- "$tmp" "$dest_file"
  log "取り込み: $name ($size bytes)"
  fetched=$((fetched + 1))
done <<< "$listing"

# --- 手元の古いものを消す（種類ごとに新しい MIN_KEEP 件は残す） ---
for prefix in ec designer uploads; do
  mapfile -t files < <(
    find "$DEST" -maxdepth 1 -type f -name "${prefix}_*" -printf '%f\n' 2>/dev/null \
      | while read -r f; do [[ "$f" =~ $NAME_RE ]] && printf '%s %s\n' "$(name_ts "$f")" "$f"; done \
      | sort -r | cut -d' ' -f2-
  )
  for ((i = MIN_KEEP; i < ${#files[@]}; i++)); do
    f="${files[$i]}"; ts="$(name_ts "$f")"
    if [[ "${ts%_*}" < "$cutoff" ]]; then
      rm -f -- "$DEST/$f" && log "期限切れを削除: $f"
    fi
  done
done

# --- 最新の回が揃っているか ---
latest="$(find "$DEST" -maxdepth 1 -type f -name 'ec_*.sql.gz' -printf '%f\n' 2>/dev/null \
  | while read -r f; do [[ "$f" =~ $NAME_RE ]] && name_ts "$f"; done | sort -r | head -n1)"
if [ -z "$latest" ]; then
  log "失敗: 手元に EC の DB のバックアップが1件もありません"
  errors=$((errors + 1))
else
  missing=""
  [ -f "$DEST/uploads_${latest}.tar.gz" ] || missing="$missing 画像"
  compgen -G "$DEST/designer_*_${latest}.sql.gz" > /dev/null || missing="$missing Designer"
  if [ -n "$missing" ]; then
    log "注意: 最新の回 $latest に揃っていないもの:$missing"
  else
    log "最新の回: $latest（EC・画像・Designer が揃っています）"
  fi
fi

log "取り込み終了: 新規 $fetched 件 / 既にあり $present 件 / 失敗 $errors 件"
if [ "$errors" -ne 0 ]; then
  exit 1
fi

# --- 取り込めた記録をサーバーに残す（時刻はサーバーの時計で書く） ---
client="$(hostname 2>/dev/null | tr -cd 'A-Za-z0-9._-')"
if ! rsh "cd -- '$REMOTE_DIR' && { echo \"time=\$(date +%s)\"; echo 'run=$latest'; echo 'client=${client:-unknown}'; } > .pull-status.tmp && mv -f .pull-status.tmp .pull-status"; then
  log "注意: 取り込みはできましたが、サーバーに記録を残せませんでした"
  exit 1
fi
exit 0
