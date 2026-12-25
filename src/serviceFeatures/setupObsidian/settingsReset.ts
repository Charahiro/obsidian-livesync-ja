import { uiText } from "@/common/uiText";
import { LOG_LEVEL_NOTICE, LOG_LEVEL_VERBOSE, Logger } from "@vrtmrz/livesync-commonlib/compat/common/logger";
import type { NecessaryServicesInterfaces } from "@vrtmrz/livesync-commonlib/compat/interfaces/ServiceModule";
import type { ObsidianLiveSyncSettings } from "@vrtmrz/livesync-commonlib/compat/common/types";
import { createNewVaultSettings } from "@vrtmrz/livesync-commonlib/settings";

/** Return the complete unconfigured settings to persist when discarding this Vault's setup. */
export function createCoreSettingsAfterFullReset(): ObsidianLiveSyncSettings {
    return { ...createNewVaultSettings(), isConfigured: false };
}

type DiscardHost = NecessaryServicesInterfaces<"appLifecycle" | "database" | "setting" | "UI", never>;

/**
 * Apply a confirmed Discard. Persist the unconfigured state before resetting the local database
 * so the next launch offers setup even when the reset fails.
 */
export async function discardSettingsAndLocalDatabase({ services }: DiscardHost): Promise<void> {
    const { appLifecycle, database, setting, UI } = services;
    appLifecycle.setSuspended(true);
    appLifecycle.resetIsReady();
    try {
        await setting.updateSettings(createCoreSettingsAfterFullReset, true);
    } catch (error) {
        Logger(error, LOG_LEVEL_VERBOSE);
        Logger(
            uiText("The new settings could not be saved. The local database was left intact. Synchronisation is paused.", "新しい設定を保存できませんでした。ローカルデータベースは変更していません。同期は一時停止中です。"),
            LOG_LEVEL_NOTICE
        );
        return;
    }

    let reset = false;
    try {
        reset = await database.resetDatabase({ cancelPendingUse: true });
    } catch (error) {
        Logger(error, LOG_LEVEL_VERBOSE);
    }
    if (!reset) {
        const restart = uiText("Restart Obsidian", "Obsidian を再起動");
        await UI.confirm.askSelectStringDialogue(
            uiText("Settings have been reset, but the local database may still contain data. Obsidian will restart when you close this message.", "設定はリセットされましたが、ローカルデータベースにデータが残っている可能性があります。このメッセージを閉じると Obsidian が再起動します。"),
            [restart],
            { defaultAction: restart }
        );
    }
    appLifecycle.performRestart();
}
