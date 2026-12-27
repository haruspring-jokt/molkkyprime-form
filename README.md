# molkkyprime-form

モルック関東プライムリーグ（MKPL）の試合速報フォームです。
現行のGoogleフォーム（ユクシ／チャレンジ別）を置き換える自作フォームで、
`form.molkkyprime.com` に配置し、Cloud Runで配信・受付します。

## v1で目指すこと

実装済み・未実装の詳細は
[実装状況](docs/REQUIREMENTS.md#10-実装状況2026-12-27)を参照してください。

- シーズン／ディビジョン／ホームクラブ／アウェイクラブで試合を絞り込み
  - 終了済み・送信済みの試合も表示し、送信済みは `【送信済】GE32_7節_コブラ_NXG` のように表示
- 試合を選ぶと両クラブの選手一覧が表示され、出場選手（1セットでも出場した選手。ベンチ入りのみは除く）にチェック
- セット内訳（例: 4-2）を入れると、そのセット数分の点数欄が表示される
- 画面は1つにまとめ、送信完了はモーダルで表示
- URLパラメータ（`?season=2026-27&division=yukshi&match=GE32`）で試合を事前選択できる
  - 将来、Discordの試合チャンネル（mkpldiscord）から直接開けるようにするための布石

## データの流れ

```text
フォーム (form.molkkyprime.com / Cloud Run)
  → 対象管理シートの「結果受付」へ記録
  → 「結果速報」へ反映、Gameの数式反映を確認
  → 両フラグONの場合のみJSON更新 → 公式サイトに反映
                               → 新規送信のみDiscord速報をポスト
```

既存の「管理スプレッドシート → APIスプレッドシート → GCS → HP」の連携は維持します。
フォームは管理シートに紐づくGASの後続処理を代替します。
「フォーム設定」のフラグが片方でもOFF、または読み取れない場合は、
JSON更新とDiscord投稿の両方をスキップし、受付ログに記録します。
両方ONの場合、API GASでJSONを更新した後、新規送信のみDiscordに投稿します。
JSON更新が失敗してもDiscord投稿は実行します。切替まではフラグをOFFにしてください。
接続先の設定と失敗時の対応は[運用チェックリスト](docs/OPERATIONS.md#apps-script連携)を参照してください。

## ドキュメント

- [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md) — 要件定義（Copilotへの依頼はまずこれを読む）
- [docs/OPERATIONS.md](docs/OPERATIONS.md) — デプロイ・DNS・連携先の設定チェックリスト
- [AGENTS.md](AGENTS.md) — AIエージェント向け作業ルール

## 開発

### 開発・ローカル実行

Node.js 22.12以上で `npm install`、`npm run dev` を実行し、
`http://localhost:5173` を開きます。画面やAPIのソース変更は自動で反映されます
（ページ再読み込み時はフォームの入力内容が消えます）。終了するには Ctrl+C を押してください。
ポート5173が使用中の場合は、使用中のプロセスを終了してから起動してください。
`npm test` で検証ロジックをテストできます。

ビルド済みの画面を確認する場合は `npm run build`、`npm start` を実行し、
`http://localhost:8080` を開きます。こちらは自動更新されません。
ローカルの `.env` は自動では読み込まれないため、実行前に環境変数として設定してください。
Sheets／Firestoreへの書き込みには `GCP_PROJECT_ID`、`YUKSHI_SPREADSHEET_ID`、
`CHALLENGE_SPREADSHEET_ID` が必要です。ローカルでは `LOCAL_IMPERSONATE_SERVICE_ACCOUNT`
に実行サービスアカウントを設定し、Sheetsスコープを含む借用認証を使います。
`PORT` と `CURRENT_SEASON` の既定値はそれぞれ8080と2026-27です。
`PORT` はビルド済みサーバー用で、開発サーバーは5173番です。

受付APIはサーバー側で試合・選手・スコアを検証し、Firestoreで冪等性を確保します。
結果速報は新規追記・訂正更新し、結果受付へ履歴を記録します。Gameのスコアと選手数式の
反映も送信ごとに確認します。終了・送信済み表示は引き続き公式JSONに基づきます。

技術スタックはNode.js + TypeScriptを使用し、Cloud Runでは単一サービスから
静的画面とAPIを配信する想定です。デプロイ手順は未確定です。

環境変数は [.env.example](.env.example) を参照。秘密情報（シートID、共有シークレット等）は
コミットせず、Cloud Runの環境変数／Secret Managerで渡します。
