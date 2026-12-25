# Self-hosted LiveSync 日本語版 1.0.34

upstream Self-hosted LiveSync 1.0.34 を取り込んだ日本語版です。

## セキュリティ

- 特定の条件下で、書き出した設定データに機密情報が含まれることがある問題を修正しました。更新を推奨します。（#1218）
- 設定の永続化とJSONの競合処理を改善しました。

## 謝辞

貢献してくださった @kimjansheden（#1218）に感謝します。

## BRATによる導入手順（推奨）

1. Obsidian の**コミュニティプラグイン**から BRAT をインストールして有効化します。
2. BRAT の**Add a beta plugin for testing**を開きます。
3. 追加するリポジトリに `https://github.com/Charahiro/obsidian-livesync-ja` を指定します。
4. インストール後、Obsidian のコミュニティプラグイン画面で**Self-hosted LiveSync 日本語版**を有効化します。
5. 本家版と日本語版を同時に有効化しないでください。切替前に Vault とリモートデータをバックアップしてください。
6. 複数端末で利用する場合は、すべての端末を同じ日本語版バージョンへ更新してください。

## 配布物

- `manifest.json`（BRAT 取得用）
- `main.js`（BRAT 取得用）
- `styles.css`（BRAT 取得用）
- 配布用 ZIP パッケージ
