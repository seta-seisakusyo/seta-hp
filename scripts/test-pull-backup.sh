#!/usr/bin/env bash
# check の第2引数は eval するので一重引用符のままでよい
# shellcheck disable=SC2016,SC2034
# scripts/pull-backup.sh のテスト（#464）。本番には接続しない。
# ssh を偽物に差し替え、一時ディレクトリを「サーバーのホーム」として実際のコマンドを走らせる。
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PULL="$SCRIPT_DIR/pull-backup.sh"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

pass=0 fail=0
ok() { echo "OK   $1"; pass=$((pass + 1)); }
ng() { echo "NG   $1"; fail=$((fail + 1)); }
check() { if eval "$2"; then ok "$1"; else ng "$1"; fi; }

# 偽の ssh: -o の組とホスト名を読み飛ばし、残りを FAKE_REMOTE_HOME で bash -c に渡す
FAKE_SSH="$WORK/fake-ssh"
cat > "$FAKE_SSH" <<'EOF'
#!/usr/bin/env bash
while [ "$#" -gt 0 ]; do
  case "$1" in
    -o) shift 2 ;;
    *) shift; break ;;   # ホスト名
  esac
done
cmd="$*"
[ -n "${FAKE_SSH_FAIL:-}" ] && exit 255
cd "$FAKE_REMOTE_HOME" || exit 255
if [ -n "${FAKE_TRUNCATE:-}" ] && [[ "$cmd" == "cat -- "*"$FAKE_TRUNCATE"* ]]; then
  bash -c "$cmd" | head -c 3; exit 0
fi
if [ -n "${FAKE_FLIP:-}" ] && [[ "$cmd" == "cat -- "*"$FAKE_FLIP"* ]]; then
  bash -c "$cmd" | tr 'a-z' 'A-Z'; exit 0
fi
exec bash -c "$cmd"
EOF
chmod +x "$FAKE_SSH"

REMOTE_HOME="$WORK/remote"
REMOTE="$REMOTE_HOME/seta-hp/backups"
DEST="$WORK/local"
mkdir -p "$REMOTE"

d1="$(date -d '-1 day' +%Y%m%d)_040001"
d2="$(date -d '-2 day' +%Y%m%d)_040002"
old="$(date -d '-40 day' +%Y%m%d)_040003"

put() { # put <name> <content> [touch -d の時刻]
  printf '%s' "$2" > "$REMOTE/$1"
  touch -d "${3:-2 hours ago}" "$REMOTE/$1"
}
put "ec_app_db_$d1.sql.gz" "ec-one"
put "uploads_$d1.tar.gz" "uploads-one"
put "designer_kazalove_$d1.sql.gz" "designer-one"
put "ec_app_db_$d2.sql.gz" "ec-two"
put "ec_app_db_$old.sql.gz" "ec-old"
put "notes.txt" "not a backup"
put ".pull-status-like" "x"

run() {
  PULL_SSH="$FAKE_SSH" PULL_DEST="$DEST" FAKE_REMOTE_HOME="$REMOTE_HOME" \
    bash "$PULL" > "$WORK/out" 2>&1
}

# 1. 初回の取り込み
run; rc=$?
check "初回は成功する" '[ "$rc" -eq 0 ]'
for f in "ec_app_db_$d1.sql.gz" "uploads_$d1.tar.gz" "designer_kazalove_$d1.sql.gz" "ec_app_db_$d2.sql.gz"; do
  check "取り込まれ中身が同じ: $f" 'cmp -s "$REMOTE/$f" "$DEST/$f"'
done
check "保持期間より古いものは取らない" '[ ! -e "$DEST/ec_app_db_$old.sql.gz" ]'
check "バックアップ以外の名前は取らない" '[ ! -e "$DEST/notes.txt" ] && [ ! -e "$DEST/.pull-status-like" ]'
check "一時ファイルが残らない" '[ -z "$(find "$DEST" -name "*.part")" ]'
check "サーバーに取り込みの記録を書く" 'grep -qE "^time=[0-9]+$" "$REMOTE/.pull-status" && grep -qx "run=$d1" "$REMOTE/.pull-status"'
check "揃った回を報告する" 'grep -q "最新の回: $d1（EC・画像・Designer が揃っています）" "$WORK/out"'
check "ログを手元に残す" 'grep -q "取り込み終了: 新規 4 件" "$DEST/pull.log"'

# 2. 2回目は取り直さない
run; rc=$?
check "2回目も成功する" '[ "$rc" -eq 0 ]'
check "2回目は新規 0 件" 'grep -q "新規 0 件 / 既にあり 4 件" "$WORK/out"'

# 3. 書き込み中（更新直後）のファイルは取らない
put "ec_app_db_$(date +%Y%m%d)_040000.sql.gz" "writing" "now"
run
check "更新直後のファイルは取らない" '[ ! -e "$DEST/ec_app_db_$(date +%Y%m%d)_040000.sql.gz" ]'
rm -f "$REMOTE/ec_app_db_$(date +%Y%m%d)_040000.sql.gz"

# 4. サイズが合わなければ失敗し、正式な名前にしない。記録も更新しない
d3="$(date -d '-3 day' +%Y%m%d)_040004"
put "ec_app_db_$d3.sql.gz" "ec-three"
touch -d '1 day ago' "$REMOTE/.pull-status"
FAKE_TRUNCATE="ec_app_db_$d3" run; rc=$?
check "サイズ違いは失敗（終了コード 1）" '[ "$rc" -eq 1 ]'
check "サイズ違いのファイルは置かない" '[ ! -e "$DEST/ec_app_db_$d3.sql.gz" ] && [ -z "$(find "$DEST" -name "*.part")" ]'
check "失敗した回は記録を書かない" '[ -z "$(find "$REMOTE/.pull-status" -mmin -60)" ]'

# 5. 中身が違えば（サイズは同じ）SHA-256 で弾く
FAKE_FLIP="ec_app_db_$d3" run; rc=$?
check "SHA-256 違いは失敗" '[ "$rc" -eq 1 ] && grep -q "SHA-256 が合いません" "$WORK/out"'
check "SHA-256 違いのファイルは置かない" '[ ! -e "$DEST/ec_app_db_$d3.sql.gz" ]'

# 6. 次の回で取り直せる
run; rc=$?
check "次の回で取り直せる" '[ "$rc" -eq 0 ] && cmp -s "$REMOTE/ec_app_db_$d3.sql.gz" "$DEST/ec_app_db_$d3.sql.gz"'
check "成功したら記録を更新する" '[ -n "$(find "$REMOTE/.pull-status" -mmin -60)" ]'

# 7. 接続できなければ失敗
FAKE_SSH_FAIL=1 run; rc=$?
check "接続できなければ失敗" '[ "$rc" -eq 1 ] && grep -q "一覧を取れません" "$WORK/out"'

# 8. 手元の古いものを消す（種類ごとに新しい3件は残す）
for n in 41 42 43; do
  printf 'x' > "$DEST/designer_kazalove_$(date -d "-$n day" +%Y%m%d)_040000.sql.gz"
done
printf 'x' > "$DEST/ec_app_db_$(date -d '-50 day' +%Y%m%d)_040000.sql.gz"
run
check "期限切れで新しい3件に入らないものは消す" '[ ! -e "$DEST/ec_app_db_$(date -d "-50 day" +%Y%m%d)_040000.sql.gz" ]'
check "期限切れでも種類ごとの新しい3件は残す" '[ -e "$DEST/designer_kazalove_$(date -d "-41 day" +%Y%m%d)_040000.sql.gz" ] && [ -e "$DEST/designer_kazalove_$(date -d "-42 day" +%Y%m%d)_040000.sql.gz" ]'
check "4件目以降の期限切れは消す" '[ ! -e "$DEST/designer_kazalove_$(date -d "-43 day" +%Y%m%d)_040000.sql.gz" ]'

# 9. 最新の回が揃っていなければ注意を出す（失敗にはしない）
d0="$(date +%Y%m%d)_010000"
put "ec_app_db_$d0.sql.gz" "ec-zero"
run; rc=$?
check "揃っていない回は注意を出して成功" '[ "$rc" -eq 0 ] && grep -q "注意: 最新の回 $d0 に揃っていないもの: 画像 Designer" "$WORK/out"'

# 10. 設定の誤り
for bad in "../etc" "a/../b" "x'y" "a b" "-rf"; do
  PULL_SSH="$FAKE_SSH" PULL_DEST="$DEST" PULL_REMOTE_DIR="$bad" bash "$PULL" > /dev/null 2>&1; rc=$?
  check "不正なリモートパスは拒否: $bad" '[ "$rc" -eq 2 ]'
done
PULL_SSH="$FAKE_SSH" PULL_DEST="$DEST" PULL_KEEP_DAYS=abc bash "$PULL" > /dev/null 2>&1; rc=$?
check "数字でない保持日数は拒否" '[ "$rc" -eq 2 ]'
PULL_SSH="$FAKE_SSH" PULL_DEST="$DEST" PULL_HOST="-oProxyCommand=x" bash "$PULL" > /dev/null 2>&1; rc=$?
check "- で始まるホスト名は拒否" '[ "$rc" -eq 2 ]'

# 11. 二重起動しない
mkdir "$DEST/.pull.lock"
run; rc=$?
check "実行中なら終了する" '[ "$rc" -eq 1 ] && grep -q "別の取り込みが実行中" "$WORK/out"'
rmdir "$DEST/.pull.lock"

echo "----"
echo "pass=$pass fail=$fail"
[ "$fail" -eq 0 ]
