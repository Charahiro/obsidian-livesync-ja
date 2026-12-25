export { OnDialogSettingsDefault } from "@vrtmrz/livesync-commonlib/compat/common/settingConstants";
export type { OnDialogSettings } from "@vrtmrz/livesync-commonlib/compat/common/settingConstants";

import {
    AllSettingDefault as CommonlibAllSettingDefault,
    SettingInformation as CommonlibSettingInformation,
    getConfig as getCommonlibConfig,
    getConfName as getCommonlibConfName,
    type AllSettings as CommonlibAllSettings,
    type AllSettingItemKey as CommonlibAllSettingItemKey,
    type AllStringItemKey as CommonlibAllStringItemKey,
    type AllNumericItemKey as CommonlibAllNumericItemKey,
    type AllBooleanItemKey as CommonlibAllBooleanItemKey,
} from "@vrtmrz/livesync-commonlib/compat/common/settingConstants";
import type { ConfigurationItem } from "@vrtmrz/livesync-commonlib/compat/common/types";
import type { AllMessageKeys } from "@/common/rosetta";
import type { LiveSyncMessageTranslator } from "@/common/translation";
import { currentLang, translateLiveSyncMessage } from "@/common/translation";
import {
    DEFAULT_SYNC_GUARD_SETTINGS,
    isSyncGuardSettingKey,
    type SyncGuardSettingKey,
    type SyncGuardSettings,
} from "@/modules/services/ObsidianSettingService";

// These labels are written directly in upstream's settings implementation rather
// than being message-catalogue keys. Keep their Japanese wording in source: when
// upstream assigns a catalogue key, this entry must be removed in favour of it.
const unkeyedJapaneseSettingsText: Readonly<Record<string, string>> = {
    "File identity": "ファイルの識別",
    "Use headers only for HTTP cache control (compatibility)": "HTTP キャッシュ制御にヘッダーのみを使用する（互換性）",
    "Remove the query parameter used to invalidate cached responses (the same URL behaviour as in 1.0.44 and earlier). Enable only if your CouchDB server or proxy rejects the additional cache query parameter. Older cached encrypted responses may then be reused after a remote Rebuild.":
        "キャッシュを無効にするクエリパラメーターを削除し、1.0.44 以前と同じ URL を使用します。CouchDB サーバーやプロキシが追加パラメーターを拒否する場合のみ有効にしてください。リモートの再構築後も古い暗号化済みの応答が再利用される可能性があります。",
    "Strict content check on startup": "起動時にコンテンツを厳密に確認",
    "Compare file contents even when modification time and size match. This can slow startup in large vaults.":
        "更新日時とサイズが同じ場合でもファイルの内容を比較します。大きなVaultでは起動が遅くなることがあります。",
    "Batch database updates in LiveSync mode": "LiveSync モードでデータベースをまとめて更新する",
    "Seconds. The quiet period after the latest pending update before local database processing becomes due.":
        "最新の保留中更新から、ローカルデータベースの処理が実行可能になるまでの待機時間（秒）です。",
    "Seconds. The maximum intentional wait from the first pending update before local database processing becomes due. This does not guarantee when database processing, network delivery, or reflection to another device will complete.":
        "最初の保留中の更新から、ローカルデータベースの処理が実行可能になるまでの最大待機時間（秒）です。データベース処理、ネットワーク転送、他のデバイスへの反映が完了する時刻を保証するものではありません。",
    "Wait for a bounded local quiet period before processing file updates in LiveSync mode, reducing intermediate database updates while delaying their reflection to remote devices.":
        "LiveSync モードで、端末上の編集が落ち着くまで上限時間を設けて待ち、ファイルの更新をまとめて処理します。編集中のデータベース更新が減る分、ほかの端末への反映が遅くなります。",
    "Sync Mode": "同期モード",
    "Server URI": "サーバー URI",
    Username: "ユーザー名",
    Password: "パスワード",
    "Database Name": "データベース名",
    Passphrase: "パスフレーズ",
    "Display Language": "表示言語",
    'Not all messages have been translated. And, please revert to "Default" when reporting errors.':
        "すべてのメッセージが翻訳されているわけではありません。問題を報告する際は「既定」に戻してください。",
    "Show status inside the editor": "エディター内に状態を表示",
    "Requires restart of Obsidian.": "Obsidian の再起動が必要です。",
    "Show status as icons only": "状態をアイコンだけで表示",
    "Show status on the status bar": "ステータスバーに状態を表示",
    "Show status icon instead of file warnings banner": "ファイル警告バナーの代わりに状態アイコンを表示",
    "If enabled, the ⛔ icon will be shown inside the status instead of the file warnings banner. No details will be shown.":
        "有効にすると、ファイル警告バナーの代わりに状態内へ ⛔ アイコンを表示します。詳細は表示されません。",
    "Network warning style": "ネットワーク警告の表示方法",
    "How to display network errors when the sync server is unreachable.":
        "同期サーバーに接続できない場合のネットワークエラー表示方法です。",
    "Show full banner": "バナーをすべて表示",
    "Show icon only": "アイコンのみ表示",
    "Hide completely": "完全に非表示",
    "Show only notifications": "通知のみ表示",
    "Disables logging, only shows notifications. Please disable if you report an issue.":
        "ログを無効にして通知だけを表示します。問題を報告する場合は無効にしてください。",
    "Verbose Log": "詳細ログ",
    "Show verbose log. Please enable if you report an issue.": "詳細ログを表示します。問題を報告する場合は有効にしてください。",
    "Enable advanced features": "高度な機能を有効化",
    "Enable poweruser features": "パワーユーザー向け機能を有効化",
    "Enable edge case treatment features": "例外的な状況向け機能を有効化",
    "Memory cache": "メモリーキャッシュ",
    "Memory cache size (by total items)": "メモリーキャッシュのサイズ（項目数）",
    "Local Database Tweak": "ローカルデータベースの調整",
    "Enhance chunk size": "チャンクサイズを拡張",
    "Transfer Tweak": "転送の調整",
    "Fetch chunks on demand": "必要に応じてチャンクを取得",
    "(ex. Read chunks online) If this option is enabled, LiveSync reads chunks online directly instead of replicating them locally. Increasing Custom chunk size is recommended.":
        "有効にすると、LiveSync はチャンクをローカルへ複製せず必要に応じてオンラインから直接読み込みます。カスタムチャンクサイズを大きくすることを推奨します。",
    "Batch size of on-demand fetching": "オンデマンド取得のバッチサイズ",
    "The delay for consecutive on-demand fetches": "連続したオンデマンド取得の間隔",
    "Remote Database Tweak": "リモートデータベースの調整",
    "Enable compression": "圧縮を有効化",
    "Data Compression": "データ圧縮",
    Selector: "選択ルール",
    "Customisation sync": "カスタマイズ同期",
    Hatch: "緊急対応",
    Advanced: "高度な設定",
    "Power users": "パワーユーザー",
    Patches: "互換性・例外",
    Maintenance: "メンテナンス",
    "Normal Files": "通常ファイル",
    "Synchronising files": "同期するファイル",
    "(RegExp) Empty to sync all files. Set filter as a regular expression to limit synchronising files.":
        "（正規表現）空欄ならすべてのファイルを同期します。同期対象を絞るには正規表現でフィルターを指定してください。",
    "Non-Synchronising files": "同期しないファイル",
    "(RegExp) If this is set, any changes to local and remote files that match this will be skipped.":
        "（正規表現）指定すると、これに一致するローカルおよびリモートのファイル変更をスキップします。",
    "Hidden Files": "隠しファイル",
    "Target patterns": "対象パターン",
    "Patterns to match files for syncing": "同期対象のファイルに一致させるパターンです。",
    "Ignore patterns": "除外パターン",
    "Add default patterns": "既定パターンを追加",
    Default: "既定",
    "Cross-platform": "クロスプラットフォーム",
    "Overwrite patterns": "上書きパターン",
    "Patterns to match files for overwriting instead of merging": "マージではなく上書きするファイルに一致させるパターンです。",
    "CouchDB Connection Tweak": "CouchDB 接続の調整",
    "If you reached the payload size limit when using IBM Cloudant, please decrease batch size and batch limit to a lower value.":
        "IBM Cloudant でペイロードサイズの上限に達した場合は、バッチサイズとバッチ上限を小さくしてください。",
    "Configuration Encryption": "設定の暗号化",
    "Encrypting sensitive configuration items": "機微な設定項目を暗号化",
    "Passphrase of sensitive configuration items": "機微な設定項目のパスフレーズ",
    "Use a custom passphrase": "カスタムパスフレーズを使用",
    Developer: "開発者向け",
    "E2EE Configuration": "エンドツーエンド暗号化の設定",
    "Configure E2EE": "エンドツーエンド暗号化を設定",
    Configure: "設定",
    "Configure And Change Remote": "設定してリモートを変更",
    "Scram!": "緊急停止",
    "Scram Switches": "緊急停止スイッチ",
    "Scan for Broken files": "破損ファイルをスキャン",
    "Recovery and Repair": "復旧と修復",
    "Resolve All conflicted files by the newer one": "すべての競合ファイルを新しい方で解決",
    "Resolve all conflicted files by the newer one. Caution: This will overwrite the older one, and cannot resurrect the overwritten one.":
        "すべての競合ファイルを新しい方で解決します。注意: 古い方は上書きされ、復元できません。",
    "Resolve All": "すべて解決",
    "Check and convert non-path-obfuscated files": "パス難読化されていないファイルを確認して変換",
    Perform: "実行",
    Reset: "リセット",
    "Back to non-configured": "未設定の状態に戻す",
    Back: "戻す",
    "Delete all customization sync data": "カスタマイズ同期データをすべて削除",
    Delete: "削除",
    "Compatibility (Metadata)": "互換性（メタデータ）",
    "Compatibility (Conflict Behaviour)": "互換性（競合時の動作）",
    "Compatibility (Database structure)": "互換性（データベース構造）",
    "Compatibility (Internal API Usage)": "互換性（内部 API の使用）",
    "Compatibility (Remote Database)": "互換性（リモートデータベース）",
    "Compatibility (Trouble addressed)": "互換性（問題対策済み）",
    "Edge case addressing (Database)": "例外的な状況への対応（データベース）",
    "Edge case addressing (Behaviour)": "例外的な状況への対応（動作）",
    "Edge case addressing (Processing)": "例外的な状況への対応（処理）",
    Remediation: "対処",
    "Database Adapter": "データベースアダプター",
    "Select the database adapter to use. ": "使用するデータベースアダプターを選択します。",
    "Switch to IndexedDB": "IndexedDB に切り替え",
    "Switch to IDB": "IDB に切り替え",
    "Old Algorithm": "旧アルゴリズム",
    "xxhash32 (Fast but less collision resistance)": "xxhash32（高速、衝突耐性は低め）",
    "xxhash64 (Fastest)": "xxhash64（最速）",
    "PureJS fallback  (Fast, W/O WebAssembly)": "PureJS フォールバック（高速、WebAssembly なし）",
    "Older fallback (Slow, W/O WebAssembly)": "旧フォールバック（低速、WebAssembly なし）",
    "The IndexedDB adapter often offers superior performance in certain scenarios, but it has been found to cause memory leaks when used with LiveSync mode. When using LiveSync mode, please use IDB adapter instead.":
        "IndexedDB アダプターは状況によって高い性能を発揮しますが、LiveSync モードで使うとメモリーリークが起きることが確認されています。LiveSync モードでは IDB アダプターを使用してください。",
    "Changing this setting requires migrating existing data (a bit time may be taken) and restarting Obsidian. Please make sure to back up your data before proceeding.":
        "この設定を変更するには既存データの移行（時間がかかる場合があります）と Obsidian の再起動が必要です。続行する前に必ずデータをバックアップしてください。",
    "Lock Server": "サーバーをロック",
    "Lock the remote server to prevent synchronization with other devices.": "他のデバイスとの同期を防ぐため、リモートサーバーをロックします。",
    Lock: "ロック",
    "Emergency restart": "緊急再起動",
    "Disables all synchronization and restart.": "すべての同期を無効にして再起動します。",
    "Flag and restart": "フラグを設定して再起動",
    "Reset Synchronisation information": "同期情報をリセット",
    "Reset Synchronisation on This Device": "このデバイスの同期をリセット",
    "Restore or reconstruct local database from remote.": "リモートからローカルデータベースを復元または再構築します。",
    "Overwrite Server Data with This Device's Files": "このデバイスのファイルでサーバーデータを上書き",
    "Rebuild local and remote database with local files.": "ローカルファイルからローカルおよびリモートのデータベースを再構築します。",
    "Schedule and Restart": "予約して再起動",
    Syncing: "同期中",
    Resend: "再送信",
    "Resend all chunks to the remote.": "すべてのチャンクをリモートへ再送信します。",
    "Send chunks": "チャンクを送信",
    "Reset journal received history": "ジャーナル受信履歴をリセット",
    "Initialise journal received history. On the next sync, every item except this device sent will be downloaded again.":
        "ジャーナルの受信履歴を初期化します。次回の同期では、このデバイスから送信したもの以外を再ダウンロードします。",
    "Reset received": "受信履歴をリセット",
    "Reset journal sent history": "ジャーナル送信履歴をリセット",
    "Initialise journal sent history. On the next sync, every item except this device received will be sent again.":
        "ジャーナルの送信履歴を初期化します。次回の同期では、このデバイスが受信したもの以外を再送信します。",
    "Reset sent history": "送信履歴をリセット",
    "Garbage Collection V3 (Beta)": "ガベージコレクション V3（ベータ）",
    "Perform Garbage Collection": "ガベージコレクションを実行",
    "Perform Garbage Collection to remove unused chunks and reduce database size.":
        "未使用のチャンクを削除してデータベースサイズを削減するため、ガベージコレクションを実行します。",
    "Rebuilding Operations (Remote Only)": "再構築操作（リモートのみ）",
    "Perform cleanup": "クリーンアップを実行",
    "Reduces storage space by discarding all non-latest revisions. This requires the same amount of free space on the remote server and the local client.":
        "最新以外のすべてのリビジョンを破棄して保存容量を削減します。リモートサーバーとローカルクライアントに同程度の空き容量が必要です。",
    "Overwrite remote": "リモートを上書き",
    "Overwrite remote with local DB and passphrase.": "ローカル DB とパスフレーズでリモートを上書きします。",
    Send: "送信",
    "Reset all journal counter": "すべてのジャーナルカウンターをリセット",
    "Initialise all journal history, On the next sync, every item will be received and sent.":
        "すべてのジャーナル履歴を初期化します。次回の同期では、すべての項目を受信・送信します。",
    "Reset all": "すべてリセット",
    "Purge all journal counter": "すべてのジャーナルカウンターを消去",
    "Purge all download/upload cache.": "すべてのダウンロード／アップロードキャッシュを消去します。",
    "Fresh Start Wipe": "完全消去してやり直す",
    "Delete all data on the remote server.": "リモートサーバー上のすべてのデータを削除します。",
    "Delete local database to reset or uninstall Self-hosted LiveSync":
        "Self-hosted LiveSync をリセットまたはアンインストールするため、ローカルデータベースを削除",
    "I've made a backup, mark this device 'resolved'": "バックアップを作成しました。このデバイスを「解決済み」にする",
    "I'm ready, unlock the database": "準備ができました。データベースのロックを解除",
    "No limit configured": "上限は設定されていません",
    "The remote database is locked for synchronization to prevent vault corruption because this device isn't marked as 'resolved'. Please backup your vault, reset the local database, and select 'Mark this device as resolved'. This warning will persist until the device is confirmed as resolved by replication.":
        "このデバイスが「解決済み」とマークされていないため、Vault の破損を防ぐ目的でリモートデータベースは同期用にロックされています。Vault をバックアップし、ローカルデータベースをリセットしてから「このデバイスを解決済みにする」を選択してください。複製によって解決済みと確認されるまで、この警告は表示され続けます。",
    "To prevent unwanted vault corruption, the remote database has been locked for synchronization. (This device is marked 'resolved') When all your devices are marked 'resolved', unlock the database. This warning kept showing until confirming the device is resolved by the replication":
        "不要な Vault の破損を防ぐため、リモートデータベースは同期用にロックされています（このデバイスは「解決済み」です）。すべてのデバイスが「解決済み」になったら、データベースのロックを解除してください。複製で解決済みと確認されるまで、この警告は表示され続けます。",
};

/** Translate upstream strings that have not been assigned a message-catalogue key yet. */
export function localiseUnkeyedSettingsText(text: string): string {
    if (currentLang !== "ja") return text;
    if (text.startsWith("Current adapter: ")) return `現在のアダプター: ${text.slice("Current adapter: ".length)}`;
    if (text.startsWith("Limit: ")) return `上限: ${text.slice("Limit: ".length)}`;
    return unkeyedJapaneseSettingsText[text] ?? text;
}

export type AllSettings = Omit<CommonlibAllSettings, SyncGuardSettingKey> & SyncGuardSettings;
export type AllStringItemKey = CommonlibAllStringItemKey;
export type AllNumericItemKey = Exclude<CommonlibAllNumericItemKey, SyncGuardSettingKey> | "syncGuardMinimumFiles";
export type AllBooleanItemKey = Exclude<CommonlibAllBooleanItemKey, SyncGuardSettingKey> | "syncGuardEnabled";
export type AllSettingItemKey = Exclude<CommonlibAllSettingItemKey, SyncGuardSettingKey> | SyncGuardSettingKey;
export type ValueOf<T extends AllSettingItemKey> = AllSettings[T];

const syncGuardSettingInformation: Record<SyncGuardSettingKey, ConfigurationItem> = {
    syncGuardEnabled: {
        name: "Enable SyncGuard",
        desc: "Enable device-local SyncGuard protection during synchronisation.",
    },
    syncGuardMinimumFiles: {
        name: "SyncGuard minimum files",
        desc: "Minimum number of Vault files required for SyncGuard protection to apply.",
    },
};

export const AllSettingDefault = { ...CommonlibAllSettingDefault, ...DEFAULT_SYNC_GUARD_SETTINGS };
export const SettingInformation: Partial<Record<AllSettingItemKey, ConfigurationItem>> = {
    ...CommonlibSettingInformation,
    ...syncGuardSettingInformation,
};

// Commonlib defaults `translate` to its English-only translator, so every caller which omits
// it silently renders English regardless of `displayLanguage`. Default it to the LiveSync
// catalogue instead, and re-export these wrappers under the original names so that no call
// site has to remember the second argument.

/** `getConfig` with the LiveSync catalogue applied by default. */
export function getConfig(key: AllSettingItemKey, translate: LiveSyncMessageTranslator = translateLiveSyncMessage) {
    if (isSyncGuardSettingKey(key)) {
        const info = syncGuardSettingInformation[key];
        return {
            name: translate(info.name as AllMessageKeys),
            desc: info.desc ? translate(info.desc as AllMessageKeys) : undefined,
        };
    }
    return getCommonlibConfig(key, (text, variables) => localiseUnkeyedSettingsText(translate(text, variables)));
}

/** `getConfName` with the LiveSync catalogue applied by default. See `getConfig`. */
export function getConfName(key: AllSettingItemKey, translate: LiveSyncMessageTranslator = translateLiveSyncMessage) {
    if (isSyncGuardSettingKey(key)) return translate(syncGuardSettingInformation[key].name as AllMessageKeys);
    return getCommonlibConfName(key, (text, variables) => localiseUnkeyedSettingsText(translate(text, variables)));
}
