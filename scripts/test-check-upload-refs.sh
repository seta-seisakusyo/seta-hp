#!/bin/bash
# scripts/check-upload-refs.sh の判定を、DB の代わりの固定の行で検証する（CI で実行）。
# 実際の SQL（JSON_TABLE）は scripts/test-restore.sh が本物の MySQL で通す。
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf -- "$TMP_DIR"' EXIT

fail() { echo "FAIL: $*" >&2; exit 1; }

mkdir -p "$TMP_DIR/uploads"
for name in a.webp b.webp sleeve.webp alt.webp work.webp q.webp; do
  : > "$TMP_DIR/uploads/$name"
done

rows="$TMP_DIR/rows.tsv"
check() {
  UPLOAD_REFS_QUERY_CMD="cat '$rows'" bash "$SCRIPT_DIR/check-upload-refs.sh" --uploads "$TMP_DIR/uploads" > "$TMP_DIR/out.txt" 2>&1
}

# 1. すべての形の URL が実在すれば 0。外部 URL は数えるだけ
printf '%s\t%s\t%s\n' \
  product 1 /uploads/a.webp \
  product 1 uploads/b.webp \
  sleeve 1 https://kaza-love.com/uploads/sleeve.webp \
  sleeve-alt 1 "https://www.setaseisakusyo.com/uploads/alt.webp?version=2" \
  work 3 "/uploads/work.webp#top" \
  product 2 "/uploads/q.webp?v=1" \
  product 2 https://images.example.com/uploads/a.webp \
  work 4 https://cdn.example.com/x.png > "$rows"
check || { cat "$TMP_DIR/out.txt"; fail "欠けがないのに失敗しました"; }
grep -q "画像の参照: 8 件（アップロード画像 6 件・外部 URL 2 件）" "$TMP_DIR/out.txt" || { cat "$TMP_DIR/out.txt"; fail "件数の集計"; }
echo "ok - 各形式の URL を画像ディレクトリのファイルに対応づける"

# 2. 欠けがあれば 1 を返し、種別・ID・URL を示す
printf '%s\t%s\t%s\n' \
  product 1 /uploads/a.webp \
  sleeve 5 /uploads/gone-sleeve.webp \
  sleeve-alt 5 https://kaza-love.com/uploads/gone-alt.webp \
  work 7 /uploads/gone-work.webp > "$rows"
set +e; check; status=$?; set -e
[ "$status" -eq 1 ] || { cat "$TMP_DIR/out.txt"; fail "欠けがあるのに終了コードが $status"; }
grep -q "参照先のファイルがない画像: 3 件" "$TMP_DIR/out.txt" || fail "欠けの件数"
grep -q "sleeve id=5: /uploads/gone-sleeve.webp" "$TMP_DIR/out.txt" || fail "代表スリーブの欠け"
grep -q "sleeve-alt id=5: https://kaza-love.com/uploads/gone-alt.webp" "$TMP_DIR/out.txt" || fail "ほかの対応スリーブの欠け"
grep -q "work id=7: /uploads/gone-work.webp" "$TMP_DIR/out.txt" || fail "制作事例の欠け"
echo "ok - 欠けた参照を種別・ID つきで示して 1 を返す"

# 3. ディレクトリの外やドットファイルを指す URL は、アップロード画像として扱わない
printf '%s\t%s\t%s\n' \
  product 1 /uploads/../etc/passwd \
  product 1 /uploads/.upload-sweep.json > "$rows"
check || { cat "$TMP_DIR/out.txt"; fail "不正なファイル名を欠けとして数えました"; }
echo "ok - ディレクトリの外・ドットファイルを指す URL は対象外"

# 4. DB を読めなければ 2（点検できなかったことを欠けなしと区別する）
set +e
UPLOAD_REFS_QUERY_CMD="exit 1" bash "$SCRIPT_DIR/check-upload-refs.sh" --uploads "$TMP_DIR/uploads" > /dev/null 2>&1
status=$?
set -e
[ "$status" -eq 2 ] || fail "DB を読めないときの終了コードが $status"
echo "ok - DB を読めなければ 2 を返す"

echo "all ok"
