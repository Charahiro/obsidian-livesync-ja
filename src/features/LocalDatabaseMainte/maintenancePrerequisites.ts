import { $msg } from "@/common/translation";
import { uiText, uiFormat } from "@/common/uiText";
import type { ObsidianLiveSyncSettings } from "@vrtmrz/livesync-commonlib/compat/common/types";

type MaintenancePrerequisiteSettings = Pick<
    ObsidianLiveSyncSettings,
    "readChunksOnline"
>;

type MaintenancePrerequisiteOptions = {
    operationName: string;
    settings: MaintenancePrerequisiteSettings;
    askSelectStringDialogue: (
        message: string,
        buttons: readonly [string, string],
        options: { title: string; defaultAction: string }
    ) => Promise<string | false | undefined>;
    applyPartial: (settings: Partial<ObsidianLiveSyncSettings>, saveImmediately?: boolean) => Promise<void>;
};

export async function ensureLocalDatabaseMaintenancePrerequisites({
    operationName,
    settings,
    askSelectStringDialogue,
    applyPartial,
}: MaintenancePrerequisiteOptions): Promise<boolean> {
    const requiredSettings = {
        readChunksOnline: false,
    } satisfies MaintenancePrerequisiteSettings;

    const missing = settings.readChunksOnline
        ? [uiText("- Fetch chunks on demand: Off (currently On)", "- 必要に応じてチャンクを取得：オフ（現在はオン）")]
        : [];

    if (missing.length == 0) return true;

    const APPLY = uiText("Apply and continue", "適用して続行");
    const CANCEL = $msg("Cancel");
    const result = await askSelectStringDialogue(
        uiFormat(
            "{0} requires the following settings:\n\n{1}\n\nApply these settings and continue?",
            "「{0}」には次の設定が必要です。\n\n{1}\n\nこの設定を適用して続行しますか？",
            operationName,
            missing.join("\n")
        ),
        [APPLY, CANCEL],
        {
            title: uiFormat("{0} prerequisites", "「{0}」の前提条件", operationName),
            defaultAction: CANCEL,
        }
    );

    if (result !== APPLY) return false;

    await applyPartial(requiredSettings, true);
    return true;
}
