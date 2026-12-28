# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Repository Overview

**飾Love(かざらぶ)** ブランドの EC兼ブランドサイト(`kaza-love.com`)。Next.js 15 (App Router) + MUI + Prisma + MySQL で構成されたフルスタックWebアプリケーション。
(旧ドメイン `setaseisakusyo.com` は Nginx で `kaza-love.com` へ 301 リダイレクト。サイトのドメイン参照・sitemap・canonical はすべて `kaza-love.com` に統一する。)

飾Love は、富山県高岡市の小さな工房から MLBカード・トレカコレクター向けのハンドメイドアクリルディスプレイをお届けする新ブランド。
運営事業者は個人事業所「**瀬田製作所**」(屋号)— 法的表記(特商法・プライバシーポリシー)では「販売業者: 瀬田製作所」と記載するが、サイト表示・SNS・OG情報・サブジェクト等のブランド面はすべて「飾Love」で統一する。
ブランド表記ルール・タグライン「飾る愛、というのもある。」・歴史は [`docs/file/branding_kaza-love.md`](docs/file/branding_kaza-love.md) を参照。

サイト内に決済・カート機能はない。商品ごとの外部購入URL（`purchaseUrl` = BASE、`amazonUrl` = Amazon）へ誘導し、どちらも未設定の商品はお問い合わせへ誘導する。購入先の一覧は `getPurchaseLinks()`（`src/lib/types/product.ts`）で組み立てる。

## Tech Stack

- **Frontend**: Next.js 15, React 19, MUI v6
- **Backend**: Next.js API Routes, NextAuth.js v5 (JWT + Credentials / Google OAuth)
- **Database**: MySQL 8.0, Prisma ORM
- **Deployment**: Docker, Nginx, GitHub Container Registry, GitHub Actions
- **Test**: Vitest
- **Other**: reCAPTCHA v3, Nodemailer, Zod, Google Analytics 4, X API v2

## Project Structure

```
seta-hp/
├── next/                    # Next.jsアプリケーション
│   ├── src/
│   │   ├── app/             # App Router pages & API routes
│   │   │   ├── _home/       # トップページのセクション
│   │   │   └── _legal/      # 法務ページ共通レイアウト
│   │   ├── components/      # 共有コンポーネント
│   │   │   ├── manage/      # 管理画面共通（一覧・フォーム・削除確認）
│   │   │   ├── review/      # 社内レビューコメントUI
│   │   │   ├── auth/        # ログイン・登録画面の部品
│   │   │   ├── product/     # 商品カード部品（枠・画像・タイトル・価格）
│   │   │   └── gallery/     # ギャラリー作品画像（WorkImage）
│   │   ├── lib/             # ユーティリティ
│   │   │   ├── constants/   # カテゴリ・在庫定義
│   │   │   ├── hooks/       # 管理画面CRUD用フック
│   │   │   ├── api-response.ts  # APIレスポンスヘルパー
│   │   │   ├── api-utils.ts     # API認可（requireEditor/requireAdmin）+ JSON検証
│   │   │   ├── managed-resource-route.ts # 管理リソースの一覧・削除共通処理
│   │   │   ├── admin-auth.ts    # 管理ページの認可（requireEditorPage/requireAdminPage）
│   │   │   ├── manage-routes.ts # 管理ページと必要な権限の表（MANAGE_ROUTES、middleware が使う）
│   │   │   ├── rate-limit.ts    # レート制限（DB共有対応）
│   │   │   ├── reviewCommentsGuard.ts # レビューAPIガード
│   │   │   ├── upload-validation.ts # 画像アップロード検証
│   │   │   ├── upload-paths.ts  # アップロード画像の URL⇔ファイル名と Zod スキーマ（クライアントからも読む）
│   │   │   ├── upload-storage.ts # 保存先ディレクトリ（唯一の定義）・保存・削除・X 投稿用の読み込み
│   │   │   ├── upload-variants.ts # アップロード画像の縮小版の生成（#468）
│   │   │   ├── validation.ts    # Zodバリデーション（統一済み）
│   │   │   ├── site-config.ts   # サイトURL・名称・連絡先・ロゴ・運営事業者情報・発送の定型文の定数
│   │   │   ├── metadata.ts      # ページのメタデータ（canonical・OG・X カード）を組み立てる buildPageMetadata
│   │   │   ├── navigation.ts    # ヘッダー・スマホメニュー・フッター共通のリンク定義
│   │   │   ├── x-client.ts      # X API クライアント
│   │   │   ├── auth.config.ts   # NextAuth共通設定（Cookie・JWT・pages・JWT→session）。middleware も使うので DB 等を import しない
│   │   │   ├── auth.ts          # NextAuth初期化（providers・PrismaAdapter・DBを使うcallback）
│   │   │   └── db.ts            # Prismaクライアント
│   │   ├── __tests__/       # Vitest
│   │   ├── theme/           # MUIテーマ設定
│   │   └── middleware.ts    # 管理ページの認証・権限チェック（src/app があるので src 直下に置く。直下以外では読み込まれない）
│   ├── prisma/              # Prismaスキーマ・migration・シード
│   ├── scripts/             # create-admin.sh（管理者ユーザー作成）
│   └── public/              # 静的ファイル
├── docker-compose.yml          # 本番環境（ベース）
├── docker-compose.override.yml # ローカル開発用（自動読込、port 3001）
├── docker-compose.local.yml    # ローカルビルド検証用
├── nginx/                      # Nginx設定（テンプレート + entrypoint）
├── scripts/                    # 運用スクリプト（DBバックアップ・SSL更新・監視・logrotate導入・旧イメージ削除・worktree初期化）
├── logrotate/                  # ホスト側ログのローテーション設定（setup-logrotate.sh が導入）
├── certbot/ fail2ban/ logwatch/ # 本番サーバーの証明書・防御・ログ監視設定
├── uploads/                    # アップロード画像（本番でコンテナにマウント）
└── docs/                       # ブランド資料・デザインモック
```

## Development Commands

```bash
# Docker開発環境の起動
docker compose up --build

# standaloneイメージのローカルビルド検証
docker compose -f docker-compose.yml -f docker-compose.local.yml up --build

# 個別コマンド (nextディレクトリで実行)
cd next
yarn dev              # 開発サーバー（webpack。Turbopack は Google Fonts の新URL形式を処理できず無効化）
yarn build            # プロダクションビルド
yarn lint             # ESLint（flat config: eslint.config.mjs。src とルート直下の設定・scripts・prisma/seed.js を検査）
yarn typecheck        # 型チェック (.next を再生成してから実行。src とルート直下の *.ts が対象)
yarn test             # Vitest
yarn create:admin     # 管理者ユーザーを対話形式で作成

# Prisma
npx prisma generate   # Clientの生成
npx prisma migrate deploy # migrationを空DBから順番に適用
npx prisma studio     # DB GUIツール
ADMIN_EMAIL=... ADMIN_PASSWORD=... npx prisma db seed # 管理者ユーザーを作成
```

`prisma db push` は使わない（データを失う恐れがあるため。CIでも起動スクリプト等での使用を検出して失敗させる）。

## Key Pages

### 公開ページ

| Path | Description |
|------|-------------|
| `/` | トップページ (Hero, Catalogue, Features, CTA)。ヒーローは見出しとリード文のみ（右側の画像は #329 で非表示、PC では見出し左・リード文右の下ぞろえ）。サイズ診断の告知は #326 で非表示、#471 で部品を削除（戻すときは git の履歴から） |
| `/products` | 商品一覧（`?category=` で絞り込み） |
| `/features` | 製品の特長（アクリル一枚・マグネット着脱、スリーブ／ローダー対応、壁掛け・卓上、価格など）。ヘッダー・フッター・トップの特長欄からリンク |
| `/products/[id]` | 商品詳細（存在しない・非公開なら404）。紐づいた作品を「この商品を使った展示例」として表示 |
| `/gallery` | ギャラリー（Work を表示）。各作品に「この展示に使った商品」へのリンク。`?work={id}` でその作品の拡大表示を開く |
| `/company` | 会社情報(飾Love / 運営: 瀬田製作所) |
| `/contact` | お問い合わせフォーム（ADMIN は問い合わせ管理を表示） |
| `/shipping` | 配送について |
| `/legal` | 特定商取引法に基づく表記 |
| `/privacy-policy` | プライバシーポリシー |
| `/login` | ログイン |
| `/register` | ユーザー登録 |

### 非表示ページ

| Path | Description |
|------|-------------|
| `/about` | 飾Love について(工房紹介)。#312 で非表示化（ナビ・フッター・sitemap から除外、noindex）。ページ自体は残っておりURL直打ちで表示される |

### 管理ページ（認証必要: ADMIN/EDITOR）

| Path | Description |
|------|-------------|
| `/products-manage` | 商品管理 |
| `/gallery-manage` | ギャラリー管理 |
| `/works-manage` | 互換URL（`next.config.ts` の redirects で `/gallery-manage` へリダイレクト） |
| `/news` | お知らせ管理（公開ページでの表示はない） |
| `/x-post` | X（旧Twitter）への手動投稿（**ADMIN のみ**。外部発信で取り消せないため EDITOR 不可。middleware・ページ・API の各層で ADMIN を確認し、Nginx の管理エリアIP制限にも `/x-post`・`/api/x/post` を含める） |

## Database Models

- **User**: ユーザー (ADMIN/EDITOR/VIEWER roles, cuid ID)
- **Product**: 商品 (名前, 価格, カテゴリ, 複数画像 Json, 在庫状況, 公開フラグ, ヒーロー画像フラグ（`isHeroImage`。ヒーロー画像の非表示中は管理画面に出さず、トップも読まない。保存済みの値は残す。#471）, 外部購入URL: BASE の `purchaseUrl` / Amazon の `amazonUrl`（VARCHAR(512)、amazon.co.jp 等のドメインのみ許可）)
  - `sleeve`（JSON）: 対応スリーブ（名前・メーカー・寸法・付属枚数・「スリーブなし」選択時の値引き額）。形は `productSleeveSchema`、読み取りは `parseProductSleeve()`。設計ツールからの商品登録で設計のスリーブが送られ（未送信なら変更しない）、HP 管理画面でも編集できる。商品詳細に「対応スリーブ」欄として表示。`images`（先頭が代表）と、同じ枠に入るほかのスリーブ `alternatives`（名前・メーカー・寸法・画像）も持つ。画像・ほかの対応スリーブは設計ツールから送られ、管理画面では編集しない（保存しても残す）。スリーブの画像も参照中の画像として数えるので、未使用画像の自動削除では消えない（#331）
- **Work**: ギャラリー作品（`/gallery` に表示）
- **WorkProduct**: 作品とそれに使った商品の紐づけ（多対多）。管理画面の作品編集で設定し、商品詳細⇔ギャラリーの相互リンクに使う。公開側は双方とも公開中のものだけ表示
- **News**: お知らせ (日付, タイトル, JSON contents)
- **Inquiry**: お問い合わせ
- **Account**: Google OAuthアカウント連携（セッション自体はJWT Cookie）
- **ReviewComment** / **ReviewCommentReply**: 社内レビュー用のページ内コメントと返信（`NEXT_PUBLIC_ENABLE_COMMENTS=true` の時のみ使用）
- **ApiRateLimit**: レート制限のカウンタ（DB共有ストア）

## Environment Variables

アプリの変数は `next/.env`、Docker Compose・Nginx の変数はリポジトリ直下の `.env` に設定する（それぞれ `.env.example` あり）。

### `next/.env`（アプリ）
- `DATABASE_URL`: MySQL接続文字列
- `AUTH_SECRET`: NextAuth暗号化キー
- `NEXTAUTH_URL`: 認証コールバックURL
- `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` / `NEXT_PUBLIC_GOOGLE_AUTH_ENABLED`: Google OAuth（任意。3つ揃った時のみ有効）
- `NEXT_PUBLIC_RECAPTCHA_SITE_KEY` / `RECAPTCHA_SECRET_KEY`: reCAPTCHA v3（両方揃った時のみ有効）
- `ALLOWED_RECAPTCHA_HOSTNAMES`: reCAPTCHA で許可するホスト名（カンマ区切り、任意）
- `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS`: メール送信
- `CONTACT_TO_EMAIL`: 問い合わせ通知の宛先（未設定なら `SMTP_USER`）
- `X_API_KEY` / `X_API_SECRET` / `X_ACCESS_TOKEN` / `X_ACCESS_TOKEN_SECRET`: X 投稿用（任意）
- `NEXT_PUBLIC_GA_MEASUREMENT_ID`: GA4 測定ID。静的生成ページにも埋め込むためビルド時に必要（CIではリポジトリ変数から渡す）
- `NEXT_PUBLIC_ENABLE_COMMENTS`: `true` で社内レビューコメントを有効化（本番では設定しない）
- `RATE_LIMIT_STORE`: `memory` / `database`（未設定なら `DATABASE_URL` があれば DB）
- `SSO_VERIFY_ENABLED`: `1` で `/api/auth/verify-admin` を有効化（Designer SSO）
- `SSO_COOKIE_DOMAIN` / `SSO_COOKIE_SECURE`: Designer とセッションCookieを共有するための設定。`docker-compose.yml` で本番値を固定し、ローカル用の compose で空・`0` に上書きしている
- `NEXT_PUBLIC_DESIGNER_URL`: Designer へのリンク先（既定 `https://designer.kaza-love.com`）
- `DESIGNER_API_SECRET`: 設計ツール（Designer）から商品を登録する連携APIの共有秘密。Designer 側の `HP_API_SECRET` と同じ値にする。未設定なら連携APIは 503

### リポジトリ直下 `.env`（Docker Compose / Nginx）
- `MYSQL_ROOT_PASSWORD` / `MYSQL_DATABASE` / `MYSQL_USER` / `MYSQL_PASSWORD`: MySQL コンテナ
- `IMAGE_TAG`: 本番で使うイメージのタグ
- `SERVER_NAME` / `OLD_SERVER_NAME`: Nginx と certbot（証明書の `-d`）のドメイン（旧ドメインは 301 リダイレクト）。旧ドメインをやめる手順は README「旧ドメインをやめるときの手順」。2027-06 以降に判断する
- `NOTIFY_EMAIL`: 監視の通知先（fail2ban・logwatch・`monitor.sh`・certbot）。fail2ban・logwatch の設定は `setup-monitoring.sh` がこの値を差し込んで `/etc` に置く
- `PROXY_SSO_SECRET`: Nginx が Designer へ `X-SSO-Auth` ヘッダーで渡す共有秘密
- `DEV_BIND_ADDRESS` / `DEV_PORT` / `DEV_NEXTAUTH_URL`: ローカル開発用
- `ADMIN_ALLOWED_IPS`: 管理エリア（管理ページ・管理API書込・ログイン/登録・認証API）を許可するIP/CIDR（スペース区切り、Nginx層で制限）。未設定なら制限なし。`/api/auth/session` のみ常時公開

## Critical Patterns

### API Routes
- `/api/auth/[...nextauth]`: NextAuth認証エンドポイント
- `/api/products` / `/api/works` / `/api/news`: 商品・ギャラリー・お知らせのCRUD
  - `/api/works` の POST/PUT は `productIds`（使用商品）を受け付ける。PUT は指定時のみ紐づけを入れ替え、未指定なら変更しない。管理用 GET（`includeUnpublished=true`）は `productIds` を返す
  - GET: 公開（非公開データの取得は ADMIN/EDITOR）
  - POST / PUT: ADMIN/EDITOR
  - DELETE: **ADMIN のみ**
- `/api/email`: お問い合わせ（POST 送信は公開・レート制限あり / GET 一覧・DELETE は ADMIN のみ）
- `/api/recaptcha`: reCAPTCHA検証（レート制限あり）
- `/api/register`: ユーザー登録（レート制限あり）
- `/api/upload`: 画像アップロード（POST, ADMIN/EDITOR）
- `/api/x/post`: X への投稿（POST, ADMIN のみ, レート制限あり）。`X_API_KEY` / `X_API_SECRET` / `X_ACCESS_TOKEN` / `X_ACCESS_TOKEN_SECRET` 未設定時は 503
- `/api/review-comments`（`[id]`, `[id]/replies` を含む）: 社内レビューコメントCRUD（レート制限あり）。`NEXT_PUBLIC_ENABLE_COMMENTS=true` 以外では 404
- `/api/auth/verify-admin`: nginx `auth_request` 用の管理者検証（Designer SSO）。ADMIN なら 200＋身元ヘッダー。`SSO_VERIFY_ENABLED=1` の時のみ有効で、未設定なら常に 403
- `/api/health`: 生存確認（GET, 常に `{ status: "ok" }`）。コンテナの healthcheck 用で、DB は見ない（DB の一時障害でアプリまで異常扱いにしないため）
- `/api/health/ready`: アプリから商品 DB を読めるかの確認（GET, 正常 200 / 接続失敗・3秒超過・テーブルや列の不足は 503）。商品0件は正常。デプロイ判定と `monitor.sh` が使う。理由は応答に出さず、アプリのログに `Readiness check failed: <理由>` と残す（#473）
- `/api/integrations/designer/products`: 設計ツールからの商品登録（#322）。`Authorization: Bearer <DESIGNER_API_SECRET>` で認証するサーバー間通信専用で、nginx は外部から通さない（designer-backend が Docker ネットワーク内の `next_app:3000` を直接呼ぶ）。multipart で `payload`（JSON）・`images`（商品画像）・`sleeve_images`（スリーブ画像）を受け取る。`payload.sleeve` の画像は `file:番号` で `sleeve_images` の何番目かを指し、保存した URL に置き換える（送られていない番号なら 400）。`file:` の指定は管理画面の API では受け付けない
  - POST（multipart: `payload` JSON ＋ `images` ファイル）: `designerDesignId` で照合して作成または更新。新規は必ず非公開、更新では公開状態を変えない。画像を送った時だけ差し替える
  - GET `?designerDesignId=`: 紐づく商品の ID と公開状態

API の認可とJSON検証は `src/lib/api-utils.ts` の `parseEditorJson` / `parseAdminJson` を使う。

### 管理エリアの防御（多層）
1. Nginx: `ADMIN_ALLOWED_IPS` による IP 制限（管理ページ・`/api/x/post`・ログイン/登録・認証API 等。未設定なら制限なし）
2. `next/src/middleware.ts`: `MANAGE_ROUTES`（`src/lib/manage-routes.ts`）の表で判定し、未認証はログインへ、権限不足はトップへ。`/products-manage` `/gallery-manage` `/news` は ADMIN/EDITOR、`/x-post` は ADMIN のみ。Edge ランタイムで動くので `src/lib/auth.config.ts`（DB なし）だけで NextAuth を作り、JWT Cookie を読む
3. ページ側の `requireEditorPage` / `requireAdminPage`（`src/lib/admin-auth.ts`、リダイレクト）と API 側の `requireEditor` / `requireAdmin`（`src/lib/api-utils.ts`、エラー応答）による認可

管理ページを増やすときは `MANAGE_ROUTES`・middleware の `config.matcher`（静的リテラルのみ可。表との一致は `src/__tests__/middleware.test.ts` が確認）・`nginx/docker-entrypoint.sh` の管理エリアの location・ページのガードをそろえる。セッション Cookie の名前・ドメイン（SSO）・JWT の有効期限は `auth.config.ts` にだけ書く（middleware と本体で食い違うと middleware がセッションを読めない）。

### Validation
- Zodスキーマに統一 (`src/lib/validation.ts`、レビューコメントは `src/lib/review-validation.ts`)
- InquirySchema, RegistrationSchema, RecaptchaRequestSchema, XPostSchema, Product/Work/NewsのCreate・Updateスキーマ
- XSSサニタイズ対応（xssパッケージ）。サニタイズ後の値でDBの長さ上限を検証する

### Rate Limiting
- 統一されたレート制限 (`src/lib/rate-limit.ts`, 既定はDB共有ストア)
- プリセット: register, login, loginIp, contact, recaptcha, review, reviewUpdate, xPost
- Nginx 層（`nginx/docker-entrypoint.sh`）でも IP 単位で制限し、超過は **429** で返す（`limit_req_status 429`）
  - 管理IP（`ADMIN_ALLOWED_IPS` から生成する `geo $admin_client`）からの読み取り（GET/HEAD）は、`api_read`（`/api/` と products/works/news）と `api_shared`（`/api/auth/session`・`/api/email`）で数えない。ログイン・登録（`api` 枠）と問い合わせ送信（POST）は管理IPでも数える
  - クライアントは `src/lib/api-client.ts` が 429 を JSON 解析より先に判定し（`ApiRequestError` / `isRateLimitedError`）、「アクセスが集中しています」と案内する

### Session Types
- `src/app/types/next-auth.d.ts` でSession/User/JWT型を拡張
- UserRole型: "ADMIN" | "EDITOR" | "VIEWER"

### Security Headers
- `next.config.ts` でセキュリティヘッダーを設定（HSTS, X-Frame-Options, CSP, Referrer-Policy, Permissions-Policy 等）

### SEO Routes
- `src/app/robots.ts` と `src/app/sitemap.ts` が正本（App Router Metadata Route）
- `public/robots.txt` / `public/sitemap*.xml` の静的生成物は使用しない
- sitemapはリクエスト時に公開商品をDBから取得し、静的ページと合わせて返す
- 構造化データ（JSON-LD）は `src/lib/structured-data.ts` で組み立て（Organization・Product・BreadcrumbList）、`<JsonLd data>`（`src/components/JsonLd.tsx`、`src/lib/json-ld.ts` でエスケープ）で埋め込む
- ページのメタデータは `buildPageMetadata()`（`src/lib/metadata.ts`）で組み立てる。ルートレイアウトには canonical・og:url・og:title を置かない（置くと、指定していないページがトップの値を引き継ぐ。#417）。noindex のページは `noindex: true` で canonical を出さない

### Styling
- MUIコンポーネント + カスタムテーマ (`src/theme/`)
- `sx` と法務ページ共通レイアウト（`src/app/_legal/`）で表示規則を管理
- スクロールバーは全要素で非表示、ページの横スクロールは `overflow-x: clip` で抑止（`globals.css`）
- 日本語見出しは単語途中で改行しない（h1〜h4 は `globals.css`、それ以外のタイトルは `PHRASE_WRAP_SX`）
- スマホ対応の方針: タップ領域は高さ 40〜48px、入力欄は 16px（iOS の自動ズーム防止）、商品カードは sm 未満で横並び（`COMPACT_CARD_LAYOUT_SX`）、商品詳細はスマホで購入バーを下部に固定

## 並行作業（git worktree）

複数の作業を同時に進めるときは worktree で作業ツリーを分ける。同じディレクトリを
複数のセッションで編集すると、互いの未コミット変更を取り込んでしまう事故が起きる。

```bash
# 作成 → 初期化
git worktree add ../seta-hp-<name> -b <branch>
cd ../seta-hp-<name>
bash scripts/setup-worktree.sh          # .env 等のローカル資産をメインからコピー
bash scripts/setup-worktree.sh --install # yarn install もまとめて実行する場合

# 片付け
git worktree remove ../seta-hp-<name>
```

worktree には gitignore 対象のファイル（`.env` / `next/.env` / `node_modules` /
`uploads/` / `mysql/data/`）が引き継がれない。`setup-worktree.sh` が `.env` 系を
メイン作業ツリーからコピーし、依存関係の導入手順を案内する。

**Docker スタックは必ずメイン作業ツリーでのみ起動する。**
`docker-compose.yml` は `container_name`（`next_app` / `mysql_db` / `nginx_proxy`）と
公開ポート（3001 / 2999 / 80 / 443）を固定しているため、worktree から
`docker compose up` するとメイン側のコンテナと衝突する。
worktree はコード編集・レビュー・`yarn lint` / `yarn test` / `yarn build` に使う。

## Workflow Best Practices

- `next/` ディレクトリがアプリケーション本体
- Docker環境推奨（MySQL依存のため）
- 認証が必要なページは `/login` 経由でアクセス
- 画像アップロードは `public/uploads` に保存する。本番ではリポジトリ直下の `uploads/` をコンテナの `/app/public/uploads` にマウントし、`/uploads/` は Nginx が直接配信する
- バックアップは本番の `scripts/backup-db.sh`（毎日 4:00、EC・Designer の DB と画像、14日保持）。サーバー外の写しは手元のパソコンが `scripts/pull-backup.sh` で取りに行く（Windows のタスクは `scripts/windows/register-pull-backup.ps1`。サーバーには外部の鍵を置かない。#464）
- 一覧の画像（作品・商品カード）は `UploadedImage`（`src/components/UploadedImage.tsx`）が縮小版 `/uploads-resized/<幅>/<ファイル名>` を配信する。最初の表示で WebP を作り、コンテナ内の `.next/cache/upload-variants` に置く（バックアップ対象外。デプロイで消えても作り直す）。元画像を消すと `unlinkUpload` が縮小版も消す。アニメーションなど縮小できない画像は元画像へ転送し、ギャラリーの拡大表示は常に元画像を使う（#468）
- 使われていない画像は `/api/upload` の応答後に1日1回回収する（`src/lib/upload-sweeper.ts`）。商品（画像・対応スリーブ）と作品のどこからも参照されず24時間以上たったものだけ消し、参照確認に失敗したら何も消さない。実行記録は `uploads/.upload-sweep.json`（Nginx はドットファイルを配信しない）
- ブランチ: `main`(本番) → `develop`(開発) → 作業ブランチ `{type}/{issue番号}`（例: `fix/101`, `feature/132`）
- CI/CD（`.github/workflows/deploy_production.yml`）
  - `develop` 宛の PR: migration の空DB適用・lint・typecheck・test・build・Nginx設定検証
  - `main` への push: 上記に加え、GHCR へイメージを push して本番サーバーへデプロイ。デプロイは旧アプリを止める前に、新イメージで prisma CLI が起動できるかを確認する（#381）
- 本番イメージの `node_modules` は standalone 出力の最小構成。migration 用の prisma CLI とその依存は `next/scripts/collect-prisma-cli-deps.js` がビルド時に集めてコピーし、イメージのビルドで CLI の起動確認を行う（#381）
- 依存関係の更新は Dependabot（`.github/dependabot.yml`）が毎週月曜に PR を立てる。フレームワーク（Next / React / MUI / Prisma）のメジャー更新と MySQL のマイナー更新は自動提案させておらず、手動で計画して上げる
- `deploy_production.yml` の `services.mysql.image` は Dependabot の対象外なので、compose 側の MySQL を上げたら同じ PR で合わせる。ずれていると CI の「Check version pins are in sync」が失敗する（#432）
- Node の版は `next/.nvmrc` が正本（CI の setup-node が `node-version-file` で読む）。`next/Dockerfile` の `FROM node:<major>-alpine`・`package.json` の `engines.node`・`@types/node` のメジャーを合わせる。ずれは同じ CI ステップが検出する（#432）
- `next/package.json` の `resolutions` は、依存元が古い版を固定していて Dependabot では直せない脆弱性の上書き（#394）: `postcss`（`next` が 8.4.31 を固定）と `@typescript-eslint/typescript-estree` 配下の `minimatch`（9 系に修正版がない）。依存元が新しい版を要求するようになったら外す
