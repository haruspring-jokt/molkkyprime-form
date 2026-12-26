# molkkyprime-form

モルック関東プライムリーグ（MKPL）の試合速報フォームです。
現行のGoogleフォーム（ユクシ／チャレンジ別）を置き換える自作フォームで、
`form.molkkyprime.com` に配置し、Cloud Runで配信・受付します。

## できること（v1）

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
  → 受付ログへ記録
  → 管理スプレッドシート Gameシートへ反映、出場選手タブへ記録
  → Apps Script を呼び出し（APIシートのJSON再生成 → GCSアップロード、Discord速報ポスト）
  → 公式サイト molkkyprime.com に反映
```

既存の「Gameシート → APIスプレッドシート → GCS → HP」の連携は維持します。

## ドキュメント

- [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md) — 要件定義（Copilotへの依頼はまずこれを読む）
- [docs/OPERATIONS.md](docs/OPERATIONS.md) — デプロイ・DNS・連携先の設定チェックリスト
- [AGENTS.md](AGENTS.md) — AIエージェント向け作業ルール

## 開発

技術スタックは要件定義の推奨案（Node.js + TypeScript、単一のCloud Runサービスで
静的画面とAPIを配信）を前提にしています。実装開始時に確定し、このREADMEへ
セットアップ手順（依存インストール、ローカル起動、テスト、デプロイ）を追記してください。

環境変数は [.env.example](.env.example) を参照。秘密情報（シートID、共有シークレット等）は
コミットせず、Cloud Runの環境変数／Secret Managerで渡します。
