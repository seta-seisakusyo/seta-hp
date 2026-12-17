#!/bin/bash
# 通知先・ドメインの組み立て（#434）を検証する（CI で実行）。
# - scripts/lib/notify-config.sh が fail2ban・logwatch の設定に NOTIFY_EMAIL / SERVER_NAME を差し込むこと
# - docker-compose.yml の certbot が、本番と同じ設定で従来と同じドメインの組を要求すること
#   （デプロイのたびに certonly が走るため、組が変わると本番で証明書が取り直しになる）
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf -- "$TMP_DIR"' EXIT

fail() { echo "FAIL: $*" >&2; exit 1; }

# shellcheck source=scripts/lib/notify-config.sh
. "$SCRIPT_DIR/lib/notify-config.sh"

# 1. .env から読み、両方の設定に差し込む（CRLF・引用符つきの値も読める）
printf 'SERVER_NAME="example.test"\r\nNOTIFY_EMAIL=ops+alert@example.org\r\n' > "$TMP_DIR/.env"
(
  unset NOTIFY_EMAIL SERVER_NAME
  load_notify_settings "$TMP_DIR/.env"
  [ "$NOTIFY_EMAIL" = "ops+alert@example.org" ] || fail "NOTIFY_EMAIL を読めていません: $NOTIFY_EMAIL"
  [ "$SERVER_NAME" = "example.test" ] || fail "SERVER_NAME を読めていません: $SERVER_NAME"
  render_config "$PROJECT_DIR/fail2ban/jail.local" "$TMP_DIR/jail.local"
  render_config "$PROJECT_DIR/logwatch/logwatch.conf" "$TMP_DIR/logwatch.conf"
  # 作業ツリーでは CRLF のことがあるので、改行を揃えてから比べる
  tr -d '\r' < "$TMP_DIR/jail.local" > "$TMP_DIR/jail.lf"
  tr -d '\r' < "$TMP_DIR/logwatch.conf" > "$TMP_DIR/logwatch.lf"
  grep -qx 'destemail = ops+alert@example.org' "$TMP_DIR/jail.lf" || fail "jail.local の destemail"
  grep -qx 'sender = fail2ban@example.test' "$TMP_DIR/jail.lf" || fail "jail.local の sender"
  grep -qx 'MailTo = ops+alert@example.org' "$TMP_DIR/logwatch.lf" || fail "logwatch.conf の MailTo"
  grep -qx 'MailFrom = logwatch@example.test' "$TMP_DIR/logwatch.lf" || fail "logwatch.conf の MailFrom"
)
echo "ok - .env の通知先とドメインを差し込む"

# 2. 設定ファイルに旧ドメインのアドレスを直書きしない
if grep -n 'setaseisakusyo' "$PROJECT_DIR/fail2ban/jail.local" "$PROJECT_DIR/logwatch/logwatch.conf"; then
  fail "fail2ban・logwatch の設定に旧ドメインが残っています"
fi
echo "ok - fail2ban・logwatch に旧ドメインの直書きがない"

# 2b. logwatch は件名を MIME エンコードしないので、ASCII 以外を含めると文字化けする（#477）
if tr -d '\r' < "$PROJECT_DIR/logwatch/logwatch.conf" | grep '^Subject' | LC_ALL=C grep -q '[^ -~]'; then
  fail "logwatch.conf の Subject に ASCII 以外の文字があります"
fi
echo "ok - logwatch の件名は ASCII のみ"

# 3. 未設定・不正な通知先では止める（sed に差し込めない文字を含む値も）
for bad in "" "not-an-email" "a|b@example.org" "a&b@example.org"; do
  printf 'NOTIFY_EMAIL=%s\n' "$bad" > "$TMP_DIR/bad.env"
  if ( unset NOTIFY_EMAIL SERVER_NAME; load_notify_settings "$TMP_DIR/bad.env" ) 2>/dev/null; then
    fail "不正な NOTIFY_EMAIL を受け付けました: '$bad'"
  fi
done
echo "ok - 未設定・不正な NOTIFY_EMAIL を拒否する"

# 4. 環境変数の値が .env より優先される
(
  export NOTIFY_EMAIL="env@example.org"
  load_notify_settings "$TMP_DIR/.env"
  [ "$NOTIFY_EMAIL" = "env@example.org" ] || fail "環境変数の NOTIFY_EMAIL が優先されていません"
)
echo "ok - 環境変数が優先される"

# 5. 置き換え漏れがあれば配置しない
printf 'x = __UNKNOWN__\n' > "$TMP_DIR/unknown.conf"
(
  load_notify_settings "$TMP_DIR/.env"
  if render_config "$TMP_DIR/unknown.conf" "$TMP_DIR/out.conf" 2>/dev/null; then
    fail "未知のプレースホルダーを残したまま配置しました"
  fi
  [ ! -e "$TMP_DIR/out.conf" ] || fail "失敗時に出力ファイルが残っています"
)
echo "ok - 置き換え漏れがあれば配置しない"

# 6. certbot の要求ドメイン。本番の .env（SERVER_NAME のみ設定・OLD_SERVER_NAME は既定値）で、
#    #434 以前の直書きと同じ並びになること。
if command -v docker >/dev/null && docker compose version >/dev/null 2>&1 && python3 -c "" >/dev/null 2>&1; then
  mkdir -p "$TMP_DIR/compose/next"
  touch "$TMP_DIR/compose/next/.env"
  printf 'SERVER_NAME=kaza-love.com\nIMAGE_TAG=test\n' > "$TMP_DIR/compose/prod.env"
  actual="$(docker compose --project-directory "$TMP_DIR/compose" --env-file "$TMP_DIR/compose/prod.env" \
    -f "$PROJECT_DIR/docker-compose.yml" --profile certbot config --format json \
    | python3 -c 'import json,sys; print(" ".join(json.load(sys.stdin)["services"]["certbot"]["command"]))')"
  expected="certonly --webroot --webroot-path=/var/www/certbot --email k_ryuji@setaseisakusyo.com --agree-tos --no-eff-email --cert-name kaza-love.com --keep-until-expiring -d kaza-love.com -d www.kaza-love.com -d setaseisakusyo.com -d www.setaseisakusyo.com -d designer.kaza-love.com"
  [ "$actual" = "$expected" ] || fail "certbot のコマンドが変わりました（本番で証明書が取り直しになります）:
  actual:   $actual
  expected: $expected"
  echo "ok - certbot は本番の設定で従来と同じドメインの組を要求する"

  # NOTIFY_EMAIL を設定すると certbot の --email にも使われる
  printf 'NOTIFY_EMAIL=ops@example.org\n' >> "$TMP_DIR/compose/prod.env"
  docker compose --project-directory "$TMP_DIR/compose" --env-file "$TMP_DIR/compose/prod.env" \
    -f "$PROJECT_DIR/docker-compose.yml" --profile certbot config --format json \
    | python3 -c 'import json,sys; c=json.load(sys.stdin)["services"]["certbot"]["command"]; assert c[c.index("--email")+1]=="ops@example.org", c' \
    || fail "certbot の --email に NOTIFY_EMAIL が使われていません"
  echo "ok - certbot の --email に NOTIFY_EMAIL を使う"
else
  echo "skip - docker compose か python3 がないため certbot のコマンドは確認しない"
fi

echo "all ok"
