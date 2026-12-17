#!/bin/bash
# 監視の通知先とドメインを fail2ban・logwatch の設定に差し込む（#434）。
# scripts/setup-monitoring.sh が source する。テストは scripts/test-notify-config.sh。
#
# 通知先は1か所（リポジトリ直下 .env の NOTIFY_EMAIL）にまとめ、旧ドメインのアドレスを
# 設定ファイルに直書きしない。環境変数で渡した値が .env より優先される。

# .env は source せず、必要なキーだけ取り出す（値にシェルの特殊文字があっても実行されない）。
read_root_env() {
    local env_file="$1" key="$2"
    grep -m1 "^${key}=" "$env_file" 2>/dev/null | cut -d= -f2- | tr -d '\r"'"'" || true
}

# NOTIFY_EMAIL / SERVER_NAME を決めて検証する。不正なら 1 を返す。
load_notify_settings() {
    local env_file="$1"
    NOTIFY_EMAIL="${NOTIFY_EMAIL:-$(read_root_env "$env_file" NOTIFY_EMAIL)}"
    SERVER_NAME="${SERVER_NAME:-$(read_root_env "$env_file" SERVER_NAME)}"
    SERVER_NAME="${SERVER_NAME:-kaza-love.com}"
    # sed の置換に差し込むので、区切り文字（|）や & などを含む値は受け付けない。
    if ! printf '%s' "$NOTIFY_EMAIL" | grep -qE '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+$'; then
        echo "NOTIFY_EMAIL が未設定か不正です（fail2ban・logwatch の通知先）: '${NOTIFY_EMAIL}'" >&2
        echo "リポジトリ直下の .env に NOTIFY_EMAIL=通知を受け取るアドレス を設定してください" >&2
        return 1
    fi
    if ! printf '%s' "$SERVER_NAME" | grep -qE '^[A-Za-z0-9.-]+$'; then
        echo "SERVER_NAME が不正です: '${SERVER_NAME}'" >&2
        return 1
    fi
}

# __NOTIFY_EMAIL__ / __SERVER_NAME__ を置き換えて dest に置く。置き換え漏れがあれば 1 を返し、dest は変えない。
render_config() {
    local src="$1" dest="$2"
    sed -e "s|__NOTIFY_EMAIL__|${NOTIFY_EMAIL}|g" -e "s|__SERVER_NAME__|${SERVER_NAME}|g" "$src" > "$dest.tmp"
    if grep -q '__[A-Z_]*__' "$dest.tmp"; then
        echo "置き換えられていないプレースホルダーがあります: $src" >&2
        rm -f "$dest.tmp"
        return 1
    fi
    mv "$dest.tmp" "$dest"
}
