import { uiText } from "@/common/uiText";
import { $msg } from "@/common/translation";
import type { Confirm } from "@vrtmrz/livesync-commonlib/compat/interfaces/Confirm";
import {
    ServiceRebuilder,
    type ServiceRebuilderDependencies,
} from "@vrtmrz/livesync-commonlib/compat/serviceModules/Rebuilder";
import {
    encodeIdentity,
    readPouchIdentity,
} from "@vrtmrz/livesync-commonlib/compat/pouchdb/localDatabaseIdentity";
import { UnsupportedEncryptedDocumentFormatError } from "@vrtmrz/livesync-commonlib/replication";
import { fireAndForget } from "octagonal-wheels/promises";

export class ObsidianRebuilder extends ServiceRebuilder {
    private readonly confirm: Confirm;

    constructor(services: ServiceRebuilderDependencies) {
        super(services);
        this.confirm = services.UI.confirm;
    }

    /**
     * Record the identity of the recreated Pouch for future admission checks.
     * @param pouch The Pouch created by the successful reset.
     */
    protected override async onLocalDatabaseRecreated(pouch: Parameters<typeof readPouchIdentity>[0]): Promise<void> {
        const identity = await readPouchIdentity(pouch, { propagateReadError: true });
        if (!identity) {
            throw new Error("The rebuilt local database identity could not be read.");
        }
        await this.setting.savePartialSettings({
            localDatabaseIdentity: encodeIdentity(identity.name, identity.pouchId),
        });
    }

    override $fetchLocal(makeLocalChunkBeforeSync?: boolean, preventMakeLocalFilesBeforeSync?: boolean): Promise<void> {
        return this.reportFetchFailure(super.$fetchLocal(makeLocalChunkBeforeSync, preventMakeLocalFilesBeforeSync));
    }

    override $fetchLocalDBFast(autoResume: boolean): Promise<void> {
        return this.reportFetchFailure(super.$fetchLocalDBFast(autoResume));
    }

    private async reportFetchFailure(fetch: Promise<void>): Promise<void> {
        try {
            await fetch;
        } catch (error) {
            if (UnsupportedEncryptedDocumentFormatError.findIn(error)) {
                this.confirm.askInPopup("fetch-unsupported-e2ee-format", uiText("Fetch stopped. {HERE}", "取得を停止しました。{HERE}"), (anchor) => {
                    anchor.textContent = uiText("View recovery steps", "復旧手順を表示");
                    anchor.href = "#";
                    anchor.addEventListener("click", (event) => {
                        event.preventDefault();
                        const rebuildActionLabel = $msg("Overwrite Server Data with This Device's Files");
                        fireAndForget(() =>
                            this.confirm.confirmWithMessage(
                                uiText("Fetch stopped", "取得を停止しました"),
                                uiText(
                                    "The remote database contains data in an unsupported E2EE format.\n\n1. Confirm that another device's Vault contains all the files and changes you need.\n2. Please back up the Vaults and the remote database. On that other device, use **${ACTION}** to rebuild the remote database.\n3. Run Fetch again on this device.",
                                    "リモートデータベースに未対応の E2EE 形式のデータが含まれています。\n\n1. 別の端末の Vault に必要なファイルと変更がすべてあることを確認してください。\n2. 各 Vault とリモートデータベースをバックアップしてから、その端末で **${ACTION}** を使ってリモートデータベースを再構築してください。\n3. この端末でもう一度取得してください。"
                                ).replace("${ACTION}", () => rebuildActionLabel),
                                [$msg("Close")],
                                $msg("Close")
                            )
                        );
                    });
                });
            }
            throw error;
        }
    }
}
