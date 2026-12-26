# 運用・設定チェックリスト

デプロイや外部連携の設定を進めるときの確認リストです。
実施したら日付と担当を追記してください。秘密情報の実値はここに書かないこと。

## GCP / Cloud Run

- [ ] 対象GCPプロジェクトが `molkkyprime` であることを確認
- [ ] Cloud Runサービス作成（asia-northeast1想定、最小インスタンス0）
- [ ] 実行用サービスアカウントを作成し、対象スプレッドシートへ共有
      （読み取り範囲と書き込み範囲を分けるか検討）
- [ ] 環境変数／Secret Managerへ `.env.example` の項目を設定
- [ ] GitHub Actionsからのデプロイ設定（Workload Identity Federation推奨、
      本番デプロイは承認制）

## ドメイン

- [ ] `form.molkkyprime.com` のDNS設定
      （Firebase Hostingリライト経由を推奨。証明書の発行を確認）
- [ ] `molkkyprime.com/form` から `form.molkkyprime.com` へのリダイレクト
      （molkkyprime側の作業。後続でよい）

## スプレッドシート連携

- [ ] マスタデータの正を確定（APIシート／GCS JSON、調整シート、選手リスト等）
- [ ] Gameシートの実構造（列構成）を確認し、書き込み仕様を確定
- [ ] 受付ログの保存先を確定（新規タブ想定）
- [ ] 出場選手の保存先を確定（1行＝1試合1選手の正規化タブを推奨）
- [ ] テスト用スプレッドシートを用意し、本番シートでテストしない

## Apps Script連携

- [ ] 既存Apps Script（JSON再生成→GCS、Discord速報ポスト）のデプロイ先を確認
- [ ] 外部呼び出し用の入口（`doPost` 等）と共有シークレットを追加
- [ ] `submissionId` による冪等性を確認（再呼び出しでDiscordポストが重複しない）
- [ ] 訂正時のDiscordポスト形式（【訂正】表示）を確認
- [ ] 失敗時の再実行手順を確認

## リリース前確認

- [ ] 要件定義（docs/REQUIREMENTS.md）の受け入れ条件をすべて確認
- [ ] 現行Googleフォームとの並行運用期間と切り替え手順を決める
- [ ] Discordのガイド／Notionの案内リンクを新フォームへ差し替える
- [ ] 将来要件: mkpldiscordから試合事前選択URLを投稿する改修
