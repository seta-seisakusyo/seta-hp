#!/bin/bash
# DB が参照するアップロード画像が、画像ディレクトリに実在するかを点検する（#464）。
#
# 対象: 商品画像・代表スリーブの画像・ほかの対応スリーブの画像・制作事例の画像。
# アップロード画像の URL（/uploads/<名前>、uploads/<名前>、自サイト・旧ドメインの絶対 URL）だけを
# 確かめ、外部の画像 URL は数えるだけにする（next/src/lib/images.ts・upload-paths.ts と同じ基準）。
#
# 使い方:
#   bash scripts/check-upload-refs.sh                    # 本番: compose の mysql と ./uploads
#   bash scripts/check-upload-refs.sh --container NAME --uploads DIR
#       # 復元テスト: 復元先の MySQL コンテナ（MYSQL_USER / MYSQL_PASSWORD / MYSQL_DATABASE を持つ）と展開した画像
#
# 終了コード: 0 = 欠けなし、1 = 参照先の欠けあり、2 = 点検できなかった（DB に接続できない等）
# テスト用: UPLOAD_REFS_QUERY_CMD を指定すると、DB の代わりにそのコマンドの出力
#           （"種別<TAB>ID<TAB>URL" の行）を使う（scripts/test-check-upload-refs.sh）。
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
CONTAINER=""
UPLOADS_DIR="$PROJECT_DIR/uploads"

while [ $# -gt 0 ]; do
  case "$1" in
    --container) CONTAINER="${2:-}"; shift 2 ;;
    --uploads) UPLOADS_DIR="${2:-}"; shift 2 ;;
    *) echo "不明な引数: $1" >&2; exit 2 ;;
  esac
done

if [ ! -d "$UPLOADS_DIR" ]; then
  echo "画像ディレクトリがありません: $UPLOADS_DIR" >&2
  exit 2
fi

# 商品の images は JSON 配列、sleeve は {images: [...], alternatives: [{images: [...]}]}。
# JSON の null・壊れた形は空として扱う。
QUERY="
SELECT 'product', p.id, j.url FROM \`Product\` p,
  JSON_TABLE(IF(JSON_TYPE(p.images) = 'ARRAY', p.images, JSON_ARRAY()), '\$[*]' COLUMNS (url VARCHAR(2048) PATH '\$')) j
UNION ALL
SELECT 'sleeve', p.id, j.url FROM \`Product\` p,
  JSON_TABLE(IF(JSON_TYPE(p.sleeve) = 'OBJECT', p.sleeve, JSON_OBJECT()), '\$.images[*]' COLUMNS (url VARCHAR(2048) PATH '\$')) j
UNION ALL
SELECT 'sleeve-alt', p.id, j.url FROM \`Product\` p,
  JSON_TABLE(IF(JSON_TYPE(p.sleeve) = 'OBJECT', p.sleeve, JSON_OBJECT()), '\$.alternatives[*].images[*]' COLUMNS (url VARCHAR(2048) PATH '\$')) j
UNION ALL
SELECT 'work', w.id, w.image FROM \`Work\` w WHERE w.image IS NOT NULL AND w.image <> '';
"

# 変数はコンテナ内のシェルで展開させる
# shellcheck disable=SC2016
MYSQL_CLIENT='MYSQL_PWD="$MYSQL_PASSWORD" exec mysql -N -B -u"$MYSQL_USER" "$MYSQL_DATABASE"'
run_query() {
  if [ -n "${UPLOAD_REFS_QUERY_CMD:-}" ]; then
    bash -c "$UPLOAD_REFS_QUERY_CMD"
  elif [ -n "$CONTAINER" ]; then
    printf '%s' "$QUERY" | docker exec -i "$CONTAINER" sh -c "$MYSQL_CLIENT"
  else
    printf '%s' "$QUERY" | (cd "$PROJECT_DIR" && docker compose -f docker-compose.yml exec -T mysql sh -c "$MYSQL_CLIENT")
  fi
}

if ! rows="$(run_query)"; then
  echo "DB から画像の参照を読めませんでした（点検できず）" >&2
  exit 2
fi

# URL → アップロード画像のファイル名。アップロード画像でなければ空を返す。
upload_file_name() {
  local url="$1" path
  url="${url#"${url%%[![:space:]]*}"}"; url="${url%"${url##*[![:space:]]}"}"
  case "$url" in
    /uploads/*) path="$url" ;;
    uploads/*) path="/$url" ;;
    http://*|https://*)
      local rest host
      rest="${url#*://}"
      host="${rest%%/*}"
      case "$host" in
        kaza-love.com|www.kaza-love.com|setaseisakusyo.com|www.setaseisakusyo.com) path="/${rest#*/}" ;;
        *) return 0 ;;
      esac
      [[ "$rest" == */* ]] || return 0
      [[ "$path" == /uploads/* ]] || return 0
      ;;
    *) return 0 ;;
  esac
  path="${path%%\?*}"; path="${path%%#*}"
  local name="${path#/uploads/}"
  # パーセントエンコードを戻す（保存時は encodeURIComponent。通常は UUID なので変化しない）
  name="$(printf '%b' "${name//%/\\x}")"
  case "$name" in ""|.*|*/*|*\\*) return 0 ;; esac
  printf '%s' "$name"
}

total=0 external=0 missing=0
missing_list=""
while IFS=$'\t' read -r kind id url; do
  [ -n "${kind:-}" ] || continue
  total=$((total + 1))
  name="$(upload_file_name "${url:-}")"
  if [ -z "$name" ]; then
    external=$((external + 1))
    continue
  fi
  if [ ! -f "$UPLOADS_DIR/$name" ]; then
    missing=$((missing + 1))
    missing_list+="  - ${kind} id=${id}: ${url}"$'\n'
  fi
done <<< "$rows"

echo "画像の参照: ${total} 件（アップロード画像 $((total - external)) 件・外部 URL ${external} 件）、画像ディレクトリ: $UPLOADS_DIR"
if [ "$missing" -gt 0 ]; then
  echo "参照先のファイルがない画像: ${missing} 件"
  printf '%s' "$missing_list"
  exit 1
fi
echo "参照先の欠けはありません"
