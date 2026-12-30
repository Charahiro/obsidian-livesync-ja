# Self-hosted LiveSync 日本語版 1.0.59

## 改善

- ステータスバーとエディターのアイコンを見直し、同期の進捗、アップロード待ち、未解決の競合をひと目で確認しやすくしました。[アイコンの説明](https://github.com/vrtmrz/obsidian-livesync#information-in-the-status-bar)をご覧ください。
- 幅の狭いエディターでは、関連する表示項目がまとまって折り返されます。CSS スニペットで `.livesync-status-statusline > .livesync-stat-item` を使っている場合は、`.livesync-status-statusline .livesync-stat-item` に置き換えてください。

## 修正

- Obsidian の起動時に CouchDB に接続できない場合も、自動同期の設定が適用されるようになりました。エンドツーエンド暗号化が有効な場合、リモートのチャンクの安全性を確認できなくても、定期同期や LiveSync モードを開始できます。ローカルの確認だけが成功し、安全でないチャンクが見つかった場合は、通知にリモートの件数が不明と表示されます。([#1447](https://github.com/vrtmrz/obsidian-livesync/issues/1447))
- 「サーバー要件を確認」で、CouchDB と同様に、`cors.origins` のカンマの前後に空白がある場合や、リストに `*` が含まれる場合も受け付けるようになりました。([#373](https://github.com/vrtmrz/obsidian-livesync/issues/373))

## 謝辞

CouchDB の設定チェックを修正してくださった @searchformyusername さんに感謝します。([PR #1448](https://github.com/vrtmrz/obsidian-livesync/pull/1448))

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
