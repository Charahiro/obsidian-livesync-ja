# Self-hosted LiveSync 日本語版 1.0.54

upstream Self-hosted LiveSync 1.0.54 を取り込んだ日本語版です。

## Vault 外のファイルの除外

- Obsidian で Vault 外のファイルを開いた場合に備え、`file:` で始まるパスを大文字・小文字にかかわらず組み込みのフィルターで除外します。Windows の `file:C:/…` も対象です。[上流の報告 #1390](https://github.com/vrtmrz/obsidian-livesync/issues/1390)
- **既にデータベースに保存された `file:` の記録は残り、データベース間の同期で転送される可能性があります。**

## 同期前に除外パターンを確認してください

- 通常ファイルと隠しファイルの両方で、指定した除外ファイルすべてに Git の `.gitignore` 構文を使用します。Docker と LiveSync の規則は別々のファイルにしてください。
- ワークスペースファイルを除外する場合、`.obsidian/{workspace,workspace-mobile}.json` は `.obsidian/workspace.json` と `.obsidian/workspace-mobile.json` の 2 行に分けてください。

## その他の改善

- iOS で Obsidian に戻る際、実行中のスキャンはローカルデータベースの確認が済むまで次のファイルの処理を待ちます。同じデータベースを開き直せればスキャンを継続します。失敗したファイルの件数はスキャン結果、パスはログで確認できます。
- 設定、セットアップ、データベース復旧の繁体字中国語訳を拡充しました。表示言語が未設定で Obsidian が繁体字中国語の場合、その言語を選びます。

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
