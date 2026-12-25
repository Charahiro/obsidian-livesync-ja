# Self-hosted LiveSync 日本語版 1.0.48

upstream Self-hosted LiveSync 1.0.48 を取り込んだ日本語版です。

## 起動時のスキャン

- 通常の起動時スキャンで、内容が変わっていないと確認できた Vault ファイルに、データベースに残っている削除記録を反映できるようになりました。
- ローカルに変更があるファイルや、以前の反映記録が不十分なファイルは、確認できるように残します。
- 反映記録やスキャン記録の整理が中断された場合、次回以降のスキャンで既存のローカル状態を使って再試行します。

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
