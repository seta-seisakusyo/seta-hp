#!/bin/bash
# バックアップから本番を上書きせずに復元を試し、DB と画像の組が揃っているかを確かめる（#464）。
#
# 使い方:
#   bash scripts/test-restore.sh --db backups/ec_app_db_<時刻>.sql.gz --uploads backups/uploads_<時刻>.tar.gz
#   （--uploads を省くと、--db と同じ時刻の uploads_*.tar.gz を同じディレクトリから探す）
#
# - 使い捨ての MySQL コンテナ（ネットワークなし・ポート公開なし）に復元し、終わったら消す
# - 画像は一時ディレクトリに展開する。本番の DB・uploads/ には一切触れない
# - 復元した DB の件数と migration の世代を表示し、scripts/check-upload-refs.sh で参照先の欠けを点検する
# MySQL の版は docker-compose.yml の mysql と同じイメージを使う。
# メモリを 300MB ほど使うので、本番サーバー（2GB）で行うときは空きメモリを確かめてから実行する。
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
DB_DUMP=""
UPLOADS_TAR=""

while [ $# -gt 0 ]; do
  case "$1" in
    --db) DB_DUMP="${2:-}"; shift 2 ;;
    --uploads) UPLOADS_TAR="${2:-}"; shift 2 ;;
    *) echo "不明な引数: $1" >&2; exit 2 ;;
  esac
done

[ -f "$DB_DUMP" ] || { echo "--db に EC の DB ダンプ（ec_*.sql.gz）を指定してください" >&2; exit 2; }
if [ -z "$UPLOADS_TAR" ]; then
  stamp="$(basename "$DB_DUMP" | sed -nE 's/^ec_.*_([0-9]{8}_[0-9]{6})\.sql\.gz$/\1/p')"
  UPLOADS_TAR="$(dirname "$DB_DUMP")/uploads_${stamp}.tar.gz"
fi
[ -f "$UPLOADS_TAR" ] || { echo "画像のバックアップがありません: $UPLOADS_TAR（--uploads で指定）" >&2; exit 2; }

MYSQL_IMAGE="$(awk '/^  mysql:/{f=1;next} f&&/^  [^ ]/{exit} f&&$1=="image:"{sub(/\r$/,"",$2);print $2;exit}' "$PROJECT_DIR/docker-compose.yml")"
[ -n "$MYSQL_IMAGE" ] || { echo "docker-compose.yml から MySQL のイメージを読めません" >&2; exit 2; }

TMP_DIR="$(mktemp -d)"
CONTAINER="restore-check-$$"
cleanup() {
  docker rm -f "$CONTAINER" > /dev/null 2>&1 || true
  rm -rf -- "$TMP_DIR"
}
trap cleanup EXIT

echo "復元を試します（本番には触れません）"
echo "  DB:    $DB_DUMP"
echo "  画像:  $UPLOADS_TAR"
echo "  MySQL: $MYSQL_IMAGE（使い捨てのコンテナ $CONTAINER）"

tar -xzf "$UPLOADS_TAR" -C "$TMP_DIR"
[ -d "$TMP_DIR/uploads" ] || { echo "画像のバックアップに uploads/ がありません" >&2; exit 1; }
echo "画像を展開しました: $(find "$TMP_DIR/uploads" -type f ! -name '.*' | wc -l) ファイル"

password="$(od -An -N12 -tx1 /dev/urandom | tr -d ' \n')"
docker run -d --name "$CONTAINER" --network none \
  -e MYSQL_ROOT_PASSWORD="$password" -e MYSQL_DATABASE=restore_db \
  -e MYSQL_USER=restore -e MYSQL_PASSWORD="$password" \
  "$MYSQL_IMAGE" --innodb-buffer-pool-size=64M --performance-schema=OFF > /dev/null

# 公式イメージは初期化用の一時サーバーを止めてから本番用に起動し直すので、
# 作成したユーザーで DB に接続できるまで待つ。
# 変数はコンテナ内のシェルで展開させる
# shellcheck disable=SC2016
MYSQL_CLIENT='MYSQL_PWD="$MYSQL_PASSWORD" exec mysql -N -B -u"$MYSQL_USER" "$MYSQL_DATABASE"'
for i in $(seq 1 60); do
  if echo "SELECT 1" | docker exec -i "$CONTAINER" sh -c "$MYSQL_CLIENT" > /dev/null 2>&1; then
    break
  fi
  [ "$i" -eq 60 ] && { docker logs --tail 20 "$CONTAINER" >&2; echo "MySQL が起動しませんでした" >&2; exit 1; }
  sleep 2
done

gunzip -c "$DB_DUMP" | docker exec -i "$CONTAINER" sh -c "$MYSQL_CLIENT"
echo "DB を復元しました"

echo "復元した内容:"
docker exec -i "$CONTAINER" sh -c "$MYSQL_CLIENT" <<'SQL' | sed 's/^/  /'
SELECT CONCAT('商品 ', COUNT(*), ' 件（公開 ', COALESCE(SUM(isPublished), 0), ' 件）') FROM `Product`;
SELECT CONCAT('制作事例 ', COUNT(*), ' 件') FROM `Work`;
SELECT CONCAT('お知らせ ', COUNT(*), ' 件') FROM `News`;
SELECT CONCAT('お問い合わせ ', COUNT(*), ' 件') FROM `Inquiry`;
SELECT CONCAT('ユーザー ', COUNT(*), ' 件') FROM `User`;
SELECT CONCAT('最後に適用した migration: ', migration_name) FROM `_prisma_migrations`
  WHERE finished_at IS NOT NULL ORDER BY finished_at DESC LIMIT 1;
SQL

echo "画像の参照を点検します:"
bash "$SCRIPT_DIR/check-upload-refs.sh" --container "$CONTAINER" --uploads "$TMP_DIR/uploads"
