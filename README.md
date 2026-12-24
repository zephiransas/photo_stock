# photo.zephiransas.com

Flickr から移行した写真サイト。フォトストリーム(撮影日の新しい順。撮影日ごとに日付の見出しが付く)とアルバムを表示する。
`/admin` の管理画面から写真をアップロードできる(ドラッグ&ドロップで複数枚)。
写真の詳細ページから X・LINE・リンクのコピーで共有できる(スマホなどでは端末の共有メニューも使える)。
管理者でログインしていると、写真の詳細ページに削除ボタンが出る。

## 構成

```
閲覧者 ─ HTML ─▶ fly.io (Next.js) ─▶ Supabase Postgres(写真・アルバムのメタデータ)
   └─── 画像 ──▶ CloudFront (img.photo.zephiransas.com) ─▶ S3 公開バケット(縮小版 WebP)

S3 非公開バケット: 元画像、非公開写真の縮小版(Web からは見えない)

管理者 ─ 写真 ─▶ fly.io /api/admin/photos ─ 縮小版を作る(sharp)─▶ S3、Supabase に登録
```

| 役割 | サービス | 備考 |
|---|---|---|
| Web アプリ | fly.io (Next.js 16, standalone) | アクセスがないとマシン停止。DB の結果はメモリに 1 時間キャッシュ |
| DB | Supabase | 閲覧は publishable キー + RLS(公開写真のみ読める) |
| 画像配信 | CloudFront + S3 | DNS が Route53 なので AWS で揃えた。CloudFront は月 1TB まで転送無料 |
| 元画像 | S3 (Glacier Instant Retrieval) | 保存料金が S3 標準の約 1/5 |

縮小版は長辺 640 / 1280 / 2048px の WebP で、メタデータ(GPS を含む)は付けない。

## ディレクトリ

- `src/app/` … 画面(`/` フォトストリーム、`/albums`、`/albums/[id]`、`/photos/[id]`)と無限スクロール用 API
- `src/app/admin/` … 管理画面(`/admin/login`、`/admin/upload`)
- `src/app/api/admin/photos/` … アップロード API
- `src/lib/photos.ts` … 閲覧用の DB アクセス(すべて `'use cache'` でキャッシュ)
- `src/lib/admin/photos.ts` / `src/lib/admin/private-images.ts` … 管理者にだけ見せる非公開の写真・アルバム(キャッシュしない。画像は署名付き URL)
- `src/lib/image-processing.ts` / `src/lib/storage.ts` … 縮小版の生成と S3 への保存(移行スクリプトと共通)
- `src/app/admin/actions.ts` … ログイン・アルバム作成・写真の削除(Server Action)
- `src/lib/cdn.ts` … 削除した写真の CloudFront のキャッシュを消す
- `src/components/ShareButtons.tsx` … 写真の共有ボタン(共有先の URL や OGP は `src/lib/site.ts` のサイトの URL から作る)
- `src/proxy.ts` … 管理画面のログイン確認、ログイン中のトークン更新(管理画面・写真詳細ページ・アルバム)
- `supabase/migrations/` … テーブル・RLS・関数
- `infra/` … AWS の CloudFormation テンプレートとデプロイスクリプト
- `.github/workflows/deploy.yml` … main にマージされたら fly.io にデプロイ
- `.github/workflows/db-backup.yml` … DB の週 1 回のバックアップ
- `scripts/import-flickr.ts` … Flickr エクスポートの取り込み

## セットアップ

### 1. AWS(画像の置き場所)

`infra/` の CloudFormation で管理する。CloudFront の証明書は us-east-1 にしか置けないため、スタックを 2 つに分けている。

| スタック | リージョン | 中身 |
|---|---|---|
| `photo-zephiransas-certificate` | us-east-1 | `img.photo.zephiransas.com` の証明書(Route53 で DNS 検証) |
| `photo-zephiransas` | ap-northeast-1 | S3 バケット 2 つ、CloudFront(OAC)、Route53 レコード、書き込み用 IAM ユーザー |

```sh
aws sso login --profile zephiransas   # SSO の場合
infra/deploy.sh                       # 変更内容が表示されるので、確認して y で反映
```

- バケットはスタックを消しても残る(`DeletionPolicy: Retain`)
- 非公開バケットはバージョニング有効(上書き・削除した古い版は 90 日後に消える)
- fly.io のアプリを作った後に `FLY_APP_HOSTNAME=<CNAME のあて先> infra/deploy.sh` を実行すると、`photo.zephiransas.com` の CNAME も作られる(手順は「4. fly.io」)

デプロイ後、書き込み用ユーザーのアクセスキーを発行する(秘密情報をスタックに残さないよう CloudFormation では作らない)。

```sh
aws iam create-access-key --user-name photo-zephiransas-writer --profile zephiransas
```

発行したキーは本番用の環境変数ファイル `.env.prod`(git・Docker には含めない)に `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` として保存し、移行スクリプトと fly.io の secrets で使う。
書き込み用ユーザーができるのは、写真の保存・削除と、画像の CloudFront のキャッシュ削除だけ。

スタックの出力 `DistributionId` を `.env.prod` の `CLOUDFRONT_DISTRIBUTION_ID` に入れる(写真を削除したときに CDN のキャッシュを消すため)。

```sh
aws cloudformation describe-stacks --stack-name photo-zephiransas --region ap-northeast-1 --profile zephiransas \
  --query "Stacks[0].Outputs[?OutputKey=='DistributionId'].OutputValue" --output text
```

### 2. Supabase

```sh
supabase link --project-ref <プロジェクトID>
supabase db push
```

管理画面のユーザーを作る。ダッシュボードの Authentication → Users → Add user で作るか、`.env.prod` に Supabase の値を入れて次を実行する。

```sh
pnpm admin:create --env-file .env.prod --email <メールアドレス> --password '<パスワード>'
```

あわせてダッシュボードの Authentication → Sign In / Providers で「Allow new users to sign up」をオフにする(管理者以外が登録できないように)。

### 3. Flickr からの移行(手元の Mac で実行)

1. Flickr の設定 →「Your Flickr Data」でエクスポートを依頼する(準備に数日かかることがある)
2. 届いた zip(アカウントデータと写真の両方)をすべて 1 つのフォルダに展開する
3. `.env.prod` に本番の値が入っていることを確認する(`.env.local` はローカル開発用なので使わない)
4. 実行する

```sh
pnpm install
pnpm import:flickr --export-dir ~/flickr-export --env-file .env.prod --dry-run    # 突き合わせ結果だけ表示
pnpm import:flickr --export-dir ~/flickr-export --env-file .env.prod --limit 20   # まず 20 枚で試して表示を確認
pnpm import:flickr --export-dir ~/flickr-export --env-file .env.prod              # 残りすべて
```

- 途中で止まっても、再実行すれば未処理の写真だけ処理する
- 失敗した写真は `import-failures-*.json` に出力される
- Flickr の公開設定が `public` 以外(private / friends / family)の写真は非公開として取り込む
- 動画は対象外

### 4. fly.io

アプリ `photo-zephiransas`(zephiransas@gmail.com のアカウント、リージョン nrt)。手元の flyctl は別アカウントでログインしているので、`fly auth login` は使わず、ダッシュボードのアプリの Tokens で発行した deploy トークンを `.env.prod` の `FLY_API_TOKEN` に入れて使う(値に空白を含むので `"` で囲む)。

```sh
# .env.prod のトークンを環境変数に渡して fly を実行する(画面には出さない)
export FLY_API_TOKEN="$(sed -n 's/^FLY_API_TOKEN="\(.*\)"$/\1/p' .env.prod)"

# secrets を .env.prod から登録する(IMAGE_BASE_URL は fly.toml の [env])
grep -E '^(SUPABASE_URL|SUPABASE_PUBLISHABLE_KEY|SUPABASE_SECRET_KEY|ADMIN_EMAILS|S3_REGION|S3_ACCESS_KEY_ID|S3_SECRET_ACCESS_KEY|PUBLIC_BUCKET|PRIVATE_BUCKET|ORIGINAL_STORAGE_CLASS|CLOUDFRONT_DISTRIBUTION_ID)=' .env.prod \
  | fly secrets import --stage

fly deploy --remote-only --ha=false   # マシン 1 台
```

2 回目からは、main にマージすると GitHub Actions(`.github/workflows/deploy.yml`)が同じコマンドでデプロイする。

- リポジトリの Secrets に `FLY_API_TOKEN` を登録する。値は GitHub Actions 専用の deploy トークン(ダッシュボードのアプリの Tokens で、名前を `github-actions` などにして発行する)。`.env.prod` のトークンとは分けておくと、片方だけ取り消せる
- `*.md`、`infra/`、`db-backup.yml` だけの変更ではデプロイしない(Docker イメージが変わらないため)
- マイグレーション(`supabase/migrations/`)を含む変更は自動ではデプロイしない(DB に反映する前に新しいコードが動かないように)。手元で `supabase db push` をしてから、Actions のタブの「Deploy」→「Run workflow」でデプロイする
- secrets(`fly secrets import`)は自動では変わらない。手元で変える
- 失敗すると GitHub からメールが届く。手元から `fly deploy` しても同じように反映される

初回だけ、独自ドメインの証明書と DNS を設定する。

```sh
fly certs add photo.zephiransas.com
fly certs setup photo.zephiransas.com          # CNAME のあて先(xxxx.photo-zephiransas.fly.dev)を確認
FLY_APP_HOSTNAME=<CNAME のあて先> infra/deploy.sh
fly certs check photo.zephiransas.com           # Issued になれば完了
```

### 5. DB のバックアップ(GitHub Actions)

`.github/workflows/db-backup.yml` が毎週月曜 3:17(日本時間)に本番 DB の public スキーマ(写真・アルバムのメタデータ)を `pg_dump` し、非公開バケットの `backups/db/` に置く。1 年たつと消える。写真本体は S3 にあるので対象外。

- AWS へは GitHub の OIDC で入る(アクセスキーなし)。ロール `photo-zephiransas-db-backup` は main ブランチのワークフローからだけ使え、`backups/db/` に置くことしかできない
- リポジトリの Secrets に次の 2 つを登録する
  - `SUPABASE_DB_URL` … Session pooler の接続文字列 `postgresql://postgres.<プロジェクトID>:<DB パスワード>@aws-1-ap-northeast-1.pooler.supabase.com:5432/postgres?sslmode=require`(パスワードは URL エンコードする。直接接続のホストは IPv6 のみで GitHub Actions からつながらない)
  - `AWS_BACKUP_ROLE_ARN` … スタックの出力 `BackupRoleArn`
- Actions のタブから「DB backup」→「Run workflow」で手動でも実行できる。失敗すると GitHub からメールが届く
- 公開リポジトリでは、60 日間コミットなどの動きがないと定期実行が止まる(事前にメールが届くので、Actions のタブから有効に戻す)

戻すとき(手元の `pg_restore` は 18 以上を使う):

```sh
aws s3 ls s3://photo-zephiransas-private/backups/db/ --profile zephiransas
aws s3 cp s3://photo-zephiransas-private/backups/db/<ファイル名> . --profile zephiransas

# 新しい Supabase プロジェクトに戻す: マイグレーションでテーブルを作ってからデータだけ入れる
supabase link --project-ref <プロジェクトID> && supabase db push
pg_restore --data-only --no-owner -d '<SUPABASE_DB_URL と同じ形式の接続文字列>' <ファイル名>
```

## 運用メモ

- 管理画面からアップロードした写真はすぐ反映される。移行スクリプトで追加した写真は、キャッシュ(1 時間)が切れるまで反映されないので、すぐ反映したいときは `fly machine restart`
- アップロードは 1 枚ずつ順番に処理する(fly.io のメモリ 512MB に収めるため)。45MP の JPEG で 1 枚 1 秒程度(回線が遅いと送信の時間が加わる)
- メモリ割り当てに jemalloc を使っている(Dockerfile の `LD_PRELOAD` と `MALLOC_CONF`)。glibc の標準のままだと、写真を続けてアップロードしたときにメモリが戻らずに増え続け、5〜10 枚ほどでメモリ不足になる
- HEIC(iPhone の標準形式)は未対応。JPEG で書き出してからアップロードする
- 写真の削除は、写真の詳細ページの「この写真を削除」から(管理者でログインしているときだけ表示)。画像(元画像・縮小版)、CDN のキャッシュ、DB の行の順に消し、アルバムからも外れる。消した後は次の(古い)写真へ移る
  - 非公開写真も、管理者でログインしていれば詳細ページを開けるので、同じように消せる(消した後は非公開写真も含めた並びで次の写真へ移る)
  - 間違えて消したときは、元画像だけ 90 日間は S3 から戻せる(非公開バケットのバージョニング)。`aws s3api list-object-versions --bucket photo-zephiransas-private --prefix originals/<写真の ID>.` で版を探し、削除マーカーを消すと戻る。DB の行と縮小版は戻らないので、戻した元画像を管理画面からアップロードし直す
- アルバムから開いた写真の詳細ページ(`/photos/<id>?album=<アルバムの ID>`)では、「前の写真・次の写真」がアルバムの並び順になり、アルバム名と何枚目かを出す。フォトストリームなどから開いたとき(`?album=` なし)は、フォトストリームと同じ撮影日時の順(「新しい写真・古い写真」)
- 管理者でログインしているときは、どのページでもヘッダーに「アップロード」と「ログアウト」が出る(`src/components/AdminMenu.tsx`)。ログアウトするとフォトストリームへ移る
- 非公開の写真・アルバムは、管理者でログインしているときだけ表示される(「非公開」の印が付く)。ログインしていない人には、これまでどおり存在しないページ(見つかりません)になる
  - 公開写真が 1 枚もないアルバム(Flickr で中の写真がすべて非公開だったもの)も、アルバム一覧に出る。枚数は非公開写真も含めた数
  - 画像は非公開バケットから、期限付き(2 時間)の署名付き URL で表示する。CDN は通らない
  - 非公開写真の詳細ページの「新しい写真・古い写真」は、非公開写真も含めた撮影日時の順で進む。共有ボタンは出さない
  - フォトストリームには、管理者でも非公開写真は出さない
- フォトストリームの並びは `photos.shot_at`(撮影日時。なければ投稿日時を日本時間にしたもの。生成列)。撮影日時はカメラの時計のままでタイムゾーンを持たないので、日付の見出しはその日付をそのまま使う
- 非公開の写真を公開に変える場合、縮小版を非公開バケット(`variants/{id}/`)から公開バケット(`{id}/`)へコピーしてから `is_public` を true にする(管理画面は未実装)
- Supabase の無料プランは 1 週間アクセスがないと一時停止される。サイトへのアクセスがあれば 1 時間ごとに DB を読むので通常は問題ない

## ローカル開発

ローカルの Supabase(Docker)に、サンプル写真 150 枚を入れて画面を確認できる(15 枚に 1 枚は非公開。非公開の写真だけのアルバム「非公開のアルバム」もある)。

```sh
pnpm install
supabase start                # ポートは 553xx(API: http://127.0.0.1:55321、Studio: http://127.0.0.1:55323)
cp .env.example .env.local    # 値はローカル用に書き換える(下記)
pnpm seed:local               # サンプルの Flickr エクスポートを作って取り込む(何度実行してもよい)
pnpm dev                      # http://localhost:3000
```

ローカル用の `.env.local` では、`supabase status` に表示される値を使う。

| 変数 | ローカルでの値 |
|---|---|
| `SUPABASE_URL` | `http://127.0.0.1:55321` |
| `SUPABASE_PUBLISHABLE_KEY` / `SUPABASE_SECRET_KEY` | `PUBLISHABLE_KEY` / `SECRET_KEY` |
| `IMAGE_BASE_URL` | `http://127.0.0.1:55321/storage/v1/object/public/photos-public` |
| `S3_ENDPOINT` | `http://127.0.0.1:55321/storage/v1/s3` |
| `S3_REGION` / `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | `S3_PROTOCOL_REGION` / `S3_PROTOCOL_ACCESS_KEY_ID` / `S3_PROTOCOL_ACCESS_KEY_SECRET` |
| `PUBLIC_BUCKET` / `PRIVATE_BUCKET` | `photos-public` / `photos-private`(`supabase start` で自動作成) |
| `ORIGINAL_STORAGE_CLASS` | 空 |
| `ADMIN_EMAILS` | `admin@example.com` |

開発中は写真データのキャッシュが数秒なので、取り込んだ写真はすぐ画面に出る。

管理画面は http://localhost:3000/admin(ローカルのユーザーは `admin@example.com` / `admin-password`。`pnpm seed:local` が作る。`.env.local` の `ADMIN_EMAILS` にも同じアドレスを入れておく)。

```sh
pnpm typecheck && pnpm lint
supabase stop                 # 終わったら止める
```
