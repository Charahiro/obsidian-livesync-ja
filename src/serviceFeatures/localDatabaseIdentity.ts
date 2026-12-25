import { uiText } from "@/common/uiText";
import type { NecessaryServices } from "@vrtmrz/livesync-commonlib/compat/interfaces/ServiceModule";
import {
    classifySavedIdentity,
    compareLocalDatabaseIdentity,
    encodeIdentity,
    readNodeId,
    readPouchIdentity,
    type DecodedIdentity,
} from "@vrtmrz/livesync-commonlib/compat/pouchdb/localDatabaseIdentity";
import type { EntryDoc } from "@vrtmrz/livesync-commonlib/compat/common/types";
import { createInstanceLogFunction } from "@vrtmrz/livesync-commonlib/compat/services/lib/logUtils";
import { LOG_LEVEL_INFO, LOG_LEVEL_NOTICE, LOG_LEVEL_VERBOSE } from "octagonal-wheels/common/logger";
import { fireAndForget } from "octagonal-wheels/promises";
import type PouchDB from "pouchdb-core";

type IdentityDialogueHost = Pick<NecessaryServices<"API" | "UI" | "setting" | "appLifecycle", never>, "services">;

type IdentityHost = NecessaryServices<
    "API" | "UI" | "setting" | "database" | "databaseEvents" | "appLifecycle",
    "rebuilder"
>;

/** Services and modules needed to durably accept a database identity. */
type IdentitySaveHost = NecessaryServices<"setting", "rebuilder">;

type PouchReader = <T>(operation: (database: PouchDB.Database<EntryDoc>) => Promise<T>) => Promise<T>;

type IdentityDialogueReason = "mismatch" | "failure" | "no-history" | "open-failure";

type Inspection =
    | { readonly outcome: "continue" }
    | { readonly outcome: "register"; readonly encoded: string }
    | { readonly outcome: "mismatch"; readonly saved: string; readonly observed: string }
    | { readonly outcome: "failure" | "no-history" };

/** Enter SCRAM before any dialogue: hold file reflection in both directions until restart. */
async function enterScram(
    host: IdentityDialogueHost,
    log: ReturnType<typeof createInstanceLogFunction>
): Promise<void> {
    try {
        await host.services.setting.applyPartial({ suspendFileWatching: true, suspendParseReplicationResult: true }, true);
    } catch (error) {
        // applyPartial has already enabled both switches for this session.
        log(uiText("Could not save the suspension settings. Staying paused for this session.", "一時停止の設定を保存できませんでした。今回のセッション中は一時停止を維持します。"), LOG_LEVEL_NOTICE);
        log(error, LOG_LEVEL_VERBOSE);
    }
}

/** Only an existing node ID establishes prior use when the Vault has no identity record yet. */
async function inspectLegacyNode(
    observed: DecodedIdentity,
    read: PouchReader,
    log: ReturnType<typeof createInstanceLogFunction>
): Promise<Inspection> {
    const node = await read((pouch) => readNodeId(pouch));
    if (!node) {
        log("The local database identity could not be confirmed. Staying paused.", LOG_LEVEL_INFO);
        return { outcome: "failure" };
    }
    if (node.nodeId === null) {
        log("The local database has no saved identity to verify against. Staying paused.", LOG_LEVEL_INFO);
        return { outcome: "no-history" };
    }
    return { outcome: "register", encoded: encodeIdentity(observed.name, observed.pouchId) };
}

/** Inspect the selected Pouch. Only first registration requires a node-document read. */
async function inspectSelectedDatabase(
    savedValue: unknown,
    read: PouchReader,
    log: ReturnType<typeof createInstanceLogFunction>
): Promise<Inspection> {
    const saved = classifySavedIdentity(savedValue);
    if (saved.state === "malformed") {
        log(uiText("The saved local database identity is malformed. Staying paused.", "保存済みのローカルデータベースの識別情報が不正です。一時停止を維持します。"), LOG_LEVEL_NOTICE);
        return { outcome: "failure" };
    }
    const observed = await read((pouch) => readPouchIdentity(pouch));
    if (!observed) {
        log("The local database identity could not be confirmed. Staying paused.", LOG_LEVEL_INFO);
        return { outcome: "failure" };
    }
    if (saved.state === "absent") return inspectLegacyNode(observed, read, log);
    const comparison = compareLocalDatabaseIdentity(saved.encoded, observed);
    if (comparison === "Full Matched") {
        return { outcome: "continue" };
    }
    log(
        uiText("The local database does not match the saved record for this Vault (${comparison}). Staying paused.", "ローカルデータベースがこの Vault の保存済み記録と一致しません（${comparison}）。一時停止を維持します。").replace("${comparison}", () => String(comparison)),
        LOG_LEVEL_INFO
    );
    return { outcome: "mismatch", saved: saved.encoded, observed: encodeIdentity(observed.name, observed.pouchId) };
}

/**
 * Save an accepted identity and discard any stale initial-fetch checkpoint first.
 * Checkpoints belong to the previously recorded Fetch target, so changing the
 * accepted database invalidates them. The caller supplies the freshness guard, which
 * runs before and after invalidation; live settings change only on durable success.
 */
async function saveAcceptedIdentity(
    host: IdentitySaveHost,
    log: ReturnType<typeof createInstanceLogFunction>,
    encoded: string,
    isCurrent: () => boolean
): Promise<boolean> {
    if (!isCurrent()) return false;
    try {
        await host.serviceModules.rebuilder.clearFastFetchCheckpoint();
    } catch (error) {
        log(uiText("Could not remove the previous Fast Fetch checkpoint. Staying paused.", "前回の高速取得の再開位置を削除できませんでした。一時停止を維持します。"), LOG_LEVEL_NOTICE);
        log(error, LOG_LEVEL_VERBOSE);
        return false;
    }
    if (!isCurrent()) return false;
    try {
        await host.services.setting.savePartialSettings({ localDatabaseIdentity: encoded });
        return true;
    } catch (error) {
        log(uiText("Could not save the local database identity. Staying paused.", "ローカルデータベースの識別情報を保存できませんでした。一時停止を維持します。"), LOG_LEVEL_NOTICE);
        log(error, LOG_LEVEL_VERBOSE);
        return false;
    }
}

/** Describe only what the check established, even when first registration failed. */
function identityExplanation(reason: Exclude<IdentityDialogueReason, "open-failure">): string {
    switch (reason) {
        case "mismatch":
            return uiText("The local database does not match the saved record for this Vault.", "ローカルデータベースがこの Vault の保存済み記録と一致しません。");
        case "no-history":
            return uiText("We could not find a record of which local database this Vault used before.", "この Vault が以前使用していたローカルデータベースの記録が見つかりません。");
        case "failure":
            return uiText("We could not confirm that this is the correct local database for this Vault.", "この Vault に対応するローカルデータベースであることを確認できませんでした。");
    }
}

/** Give the next action for this failure. Only a readable mismatch can be accepted. */
function identityDialogueText(reason: IdentityDialogueReason): { title: string; message: string } {
    const pause = uiText("Self-hosted LiveSync pauses file updates and synchronisation if the local database cannot be verified.", "ローカルデータベースを確認できない場合、Self-hosted LiveSync はファイルの更新と同期を一時停止します。");
    const report = uiText("To see the detailed log, close this dialogue and search for **Generate full report** in the command palette.", "詳細ログを確認するには、このダイアログを閉じてコマンドパレットで **完全レポート** を検索してください。");
    const guide = uiText("Please also refer to the troubleshooting guide in the Self-hosted LiveSync repository.", "Self-hosted LiveSync リポジトリのトラブルシューティングガイドも参照してください。");
    if (reason === "open-failure") {
        return {
            title: uiText("Could not start the local database", "ローカルデータベースを起動できませんでした"),
            message: `${pause}\n\n${uiText("We recommend restarting Obsidian to try again.", "Obsidian を再起動して再試行することをお勧めします。")}\n\n${report} ${guide}`,
        };
    }
    const explanation = identityExplanation(reason);
    const risk = uiText("Using this database could apply changes to the wrong version of a note.", "このデータベースを使うと、意図しないバージョンのノートに変更が反映される可能性があります。");
    const retry = uiText("We recommend restarting Obsidian to check the database again.", "Obsidian を再起動してデータベースを再確認することをお勧めします。");
    const message = `${pause}\n\n${explanation} ${risk}\n\n${retry}`;
    if (reason !== "mismatch") {
        const help = uiText("If the problem persists, stay paused and search for **Generate full report** in the command palette to check the detailed log.", "問題が解消しない場合は一時停止のまま、コマンドパレットで **完全レポート** を検索して詳細ログを確認してください。");
        return { title: uiText("Could not verify the local database", "ローカルデータベースを確認できませんでした"), message: `${message}\n\n${help} ${guide}` };
    }
    const adoption = uiText("Deliberately copying, editing, or restoring this plug-in's `data.json` can leave a record for a different database. If you know this is the database you intend to keep, back up the Vault, then select **${action}**. This records this database for future checks and restarts Obsidian. After restarting, you may be asked whether to resume file monitoring and apply database changes to your Vault. Resuming these operations requires another restart.", "このプラグインの `data.json` を手動でコピー、編集、復元すると、別のデータベースの記録が残ることがあります。このデータベースを使い続けてよいと確信できる場合は、Vault をバックアップしてから **${action}** を選択してください。今後の確認用にこのデータベースを記録し、Obsidian を再起動します。再起動後、ファイル監視と Vault へのデータベースの変更の反映を再開するか尋ねられる場合があります。再開にはもう一度再起動が必要です。").replace("${action}", () => uiText("Use this local database", "このローカルデータベースを使用"));
    return {
        title: uiText("Local database mismatch detected", "ローカルデータベースの不一致を検出しました"),
        message: `${message}\n\n${report} ${guide}\n\n${adoption}`,
    };
}

async function openIdentityDialogue(
    host: IdentityDialogueHost,
    reason: IdentityDialogueReason,
    isCurrent: () => boolean,
    adopt?: () => Promise<boolean>
): Promise<void> {
    if (!isCurrent()) return;
    const CLOSE = uiText("Close and stay paused", "閉じて一時停止を維持");
    const RESTART = uiText("Restart Obsidian", "Obsidian を再起動");
    const USE_THIS = uiText("Use this local database", "このローカルデータベースを使用");
    const { title, message } = identityDialogueText(reason);
    const options = adopt ? [CLOSE, USE_THIS, RESTART] : [CLOSE, RESTART];
    const choice = await host.services.UI.confirm.askSelectStringDialogue(message, options, { title, defaultAction: CLOSE });
    if (!isCurrent()) return;
    if (choice === RESTART || (choice === USE_THIS && adopt && (await adopt()) && isCurrent())) {
        host.services.appLifecycle.performRestart();
    }
}

/** Handle a failed ordinary open. A returned veto never enters this path. */
export async function reportLocalDatabaseOpenFailure(
    host: IdentityDialogueHost,
    error: unknown,
    isCurrent: () => boolean
): Promise<void> {
    if (!isCurrent() || !host.services.setting.currentSettings().isConfigured) return;
    const log = createInstanceLogFunction("SF:LocalDatabaseIdentity", host.services.API);
    log("Self-hosted LiveSync could not open the local database. Staying paused.", LOG_LEVEL_INFO);
    log(error, LOG_LEVEL_VERBOSE);
    await enterScram(host, log);
    fireAndForget(openIdentityDialogue(host, "open-failure", isCurrent));
}

/**
 * Check ordinary opens before node IDs are issued. An explicit reset records its own target.
 * Enter SCRAM before offering a decision, which can outlive rollback of the rejected owner.
 */
export function useLocalDatabaseIdentityFeature(host: IdentityHost): void {
    const log = createInstanceLogFunction("SF:LocalDatabaseIdentity", host.services.API);
    let dialogueOpen = false;
    host.services.databaseEvents.onDatabaseInitialisation.addHandler(async (db, purpose) => {
        if (!host.services.setting.currentSettings().isConfigured) return true;
        if (purpose === "reset-target") return true;
        const database = host.services.database;
        const selection = database.readiness.capture();
        // Rollback may close this owner while its dialogue is still open.
        const isCurrent = () => {
            const current = database.localDatabaseDirect;
            return selection.isCurrent() && (current === null || current === db);
        };
        const result = await inspectSelectedDatabase(
            host.services.setting.currentSettings().localDatabaseIdentity,
            (operation) => db.readFromDatabase(operation),
            log
        );
        if (!isCurrent()) return false;
        if (result.outcome === "continue") return true;
        if (result.outcome === "register") {
            if (await saveAcceptedIdentity(host, log, result.encoded, isCurrent)) return true;
            if (!isCurrent()) return false;
        }

        const adopt =
            result.outcome === "mismatch"
                ? () => saveAcceptedIdentity(host, log, result.observed, () =>
                      isCurrent() && host.services.setting.currentSettings().localDatabaseIdentity === result.saved
                  )
                : undefined;
        await enterScram(host, log);
        if (dialogueOpen) return false;
        dialogueOpen = true;
        const reason = result.outcome === "register" ? "failure" : result.outcome;
        fireAndForget(openIdentityDialogue(host, reason, isCurrent, adopt).finally(() => {
            dialogueOpen = false;
        }));
        return false;
    });
}
