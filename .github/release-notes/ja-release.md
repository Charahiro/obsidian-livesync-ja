# Self-hosted LiveSync 日本語版 1.0.58

upstream Self-hosted LiveSync 1.0.58 を取り込んだ日本語版です。

## P2P 同期を再開する前に

**CLI と WebPeer を含むすべての端末で Self-hosted LiveSync を同じバージョンに更新してください。**

## 修正

- CouchDB の初回取得から連続同期の開始までの間に手動同期を要求した場合、手動の要求をスキップして連続同期を維持するようになりました。([#1401](https://github.com/vrtmrz/obsidian-livesync/issues/1401))
- P2P ルームを開き直す際、前のセッションが終了するのを待つようになりました。再接続後に前のセッションが新しいセッションの購読を解除する問題を修正しました。
- iOS でテキストファイルを取り込むときや再スキャンするときに、UTF-8 のバイト順マーク（BOM）を保持するようになりました。([#1056](https://github.com/vrtmrz/obsidian-livesync/issues/1056))
- オブジェクトストレージ同期で、LaTeX の `\frac` など、チャンクの先頭にある文字列 `\f` が欠落する問題を修正しました。([#1439](https://github.com/vrtmrz/obsidian-livesync/issues/1439))
  - **端末にすでに誤って保存されたチャンクは、更新だけでは修復されません。** 影響を受けた場合は同期を一時停止し、すべてのコピーをバックアップしてから、[取得（Fetch）による復旧手順](https://github.com/vrtmrz/obsidian-livesync/blob/1.0.58/docs/troubleshooting.md#object-storage-drops-characters-from-a-note)に従ってください。古いレコードの一部は、チャンク ID を検証できないと元の内容を特定できない場合があります。

## CLI

- 変更されたキーと値の組、およびキューの項目だけを保存し、同期中のディスク書き込みを減らしました。([PR #1381](https://github.com/vrtmrz/obsidian-livesync/pull/1381))
- 更新後の CLI で各 Vault を初めて開く際、既存の `keyvalue-db.json` があれば `keyvalue-db.sqlite` に取り込み、元のファイルを `keyvalue-db.json.imported` に改名します。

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
