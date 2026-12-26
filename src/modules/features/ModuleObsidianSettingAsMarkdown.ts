import { $msg } from "@/common/translation";
import { uiText, uiFormat } from "@/common/uiText";
import {
    hasManagedTurnSettings,
    omitManagedTurnProfilesFromMarkdown,
    preserveManagedTurnProfilesOnMarkdownImport,
} from "@/common/core/settings/turnPrivacy";
// import { PouchDB } from "../../lib/src/pouchdb/pouchdb-browser";
import { isObjectDifferent } from "octagonal-wheels/object";
import { EVENT_SETTING_SAVED, eventHub } from "@/common/events";
import { fireAndForget } from "octagonal-wheels/promises";
import { type FilePathWithPrefix, type ObsidianLiveSyncSettings } from "@vrtmrz/livesync-commonlib/compat/common/types";
import {
    createMarkdownSettings,
    mergeMarkdownSettings,
    type MarkdownSettings,
} from "@vrtmrz/livesync-commonlib/settings";
import { parseYaml, stringifyYaml, type Editor, type MarkdownView } from "@/deps";
import { LOG_LEVEL_DEBUG, LOG_LEVEL_INFO, LOG_LEVEL_NOTICE, LOG_LEVEL_VERBOSE } from "octagonal-wheels/common/logger";
import { AbstractModule } from "@/modules/AbstractModule.ts";
import type { ServiceContext } from "@vrtmrz/livesync-commonlib/context";
import type { InjectableServiceHub } from "@vrtmrz/livesync-commonlib/compat/services/implements/injectable/InjectableServiceHub";
import type { LiveSyncCore } from "@/main.ts";
const SETTING_HEADER = "````yaml:livesync-setting\n";
const SETTING_FOOTER = "\n````";
export class ModuleObsidianSettingsAsMarkdown extends AbstractModule {
    _everyOnloadStart(): Promise<boolean> {
        this.addCommand({
            id: "livesync-export-config",
            name: `設定Markdownを手動で書き出す`,
            checkCallback: (checking) => {
                if (checking) {
                    return this.settings.settingSyncFile != "";
                }
                fireAndForget(async () => {
                    await this.services.setting.saveSettingData();
                });
            },
        });
        this.addCommand({
            id: "livesync-import-config",
            name: `設定ファイルを読み込む`,
            editorCheckCallback: (checking: boolean, editor: Editor, ctx: MarkdownView) => {
                if (checking) {
                    const doc = editor.getValue();
                    const ret = this.extractSettingFromWholeText(doc);
                    return ret.body != "";
                }
                if (ctx.file) {
                    const file = ctx.file;
                    fireAndForget(async () => await this.checkAndApplySettingFromMarkdown(file.path, false));
                }
            },
        });
        eventHub.onEvent("event-file-changed", (info: { file: FilePathWithPrefix; automated: boolean }) => {
            fireAndForget(() => this.checkAndApplySettingFromMarkdown(info.file, info.automated));
        });
        eventHub.onEvent(EVENT_SETTING_SAVED, (settings: ObsidianLiveSyncSettings) => {
            if (settings.settingSyncFile != "") {
                fireAndForget(() => this.saveSettingToMarkdown(settings.settingSyncFile));
            }
        });
        return Promise.resolve(true);
    }

    extractSettingFromWholeText(data: string): {
        preamble: string;
        body: string;
        postscript: string;
    } {
        if (data.indexOf(SETTING_HEADER) === -1) {
            return {
                preamble: data,
                body: "",
                postscript: "",
            };
        }
        const startMarkerPos = data.indexOf(SETTING_HEADER);
        const dataStartPos = startMarkerPos == -1 ? data.length : startMarkerPos;
        const endMarkerPos = startMarkerPos == -1 ? data.length : data.indexOf(SETTING_FOOTER, dataStartPos);
        const dataEndPos = endMarkerPos == -1 ? data.length : endMarkerPos;
        const body = data.substring(dataStartPos + SETTING_HEADER.length, dataEndPos);
        const ret = {
            preamble: data.substring(0, dataStartPos),
            body,
            postscript: data.substring(dataEndPos + SETTING_FOOTER.length + 1),
        };
        return ret;
    }

    async parseSettingFromMarkdown(filename: string, data?: string) {
        const file = await this.core.storageAccess.isExists(filename);
        if (!file)
            return {
                preamble: "",
                body: "",
                postscript: "",
            };
        if (data) {
            return this.extractSettingFromWholeText(data);
        }
        const parseData = data ?? (await this.core.storageAccess.readFileText(filename));
        return this.extractSettingFromWholeText(parseData);
    }

    async checkAndApplySettingFromMarkdown(filename: string, automated?: boolean) {
        if (automated && !this.settings.notifyAllSettingSyncFile) {
            if (!this.settings.settingSyncFile || this.settings.settingSyncFile != filename) {
                this._log(
                    `Setting file (${filename}) does not match the current configuration. skipped.`,
                    LOG_LEVEL_DEBUG
                );
                return;
            }
        }
        const { body } = await this.parseSettingFromMarkdown(filename);
        let newSetting = {} as Partial<ObsidianLiveSyncSettings>;
        try {
            const parsed: unknown = parseYaml(body);
            if (typeof parsed !== "object" || parsed === null) {
                throw new TypeError("The YAML settings must contain an object");
            }
            newSetting = parsed;
        } catch (ex) {
            this._log(`YAMLを解析できませんでした。`, LOG_LEVEL_NOTICE);
            this._log(ex, LOG_LEVEL_VERBOSE);
            return;
        }

        if ("settingSyncFile" in newSetting && newSetting.settingSyncFile != filename) {
            this._log(
                uiText(
                    "This setting file seems to backed up one. Please fix the filename or settingSyncFile value.",
                    "この設定ファイルはバックアップのようです。ファイル名または settingSyncFile の値を修正してください。"
                ),
                automated ? LOG_LEVEL_INFO : LOG_LEVEL_NOTICE
            );
            return;
        }

        const settingToApply = mergeMarkdownSettings(newSetting, this.settings);
        preserveManagedTurnProfilesOnMarkdownImport(newSetting, this.settings, settingToApply);
        const oldSetting = this.generateSettingForMarkdown(
            this.settings,
            settingToApply.writeCredentialsForSettingSync
        );
        if (!isObjectDifferent(oldSetting, this.generateSettingForMarkdown(settingToApply))) {
            this._log(
                uiText("Setting markdown has been detected, but not changed.", "設定 Markdown を検出しましたが、変更はありません。"),
                automated ? LOG_LEVEL_INFO : LOG_LEVEL_NOTICE
            );
            return;
        }
        const addMsg =
            this.settings.settingSyncFile != filename
                ? uiText(" (This is not-active file)", "（現在使用中のファイルではありません）")
                : "";
        this.core.confirm.askInPopup(
            "apply-setting-from-md",
            uiFormat(
                "Setting markdown {0}{1} has been detected. Apply this from {HERE}.",
                "設定 Markdown「{0}」{1}を検出しました。{HERE}から適用できます。",
                filename,
                addMsg
            ),
            (anchor) => {
                anchor.text = uiText("HERE", "こちら");
                anchor.addEventListener("click", () => {
                    fireAndForget(async () => {
                        const APPLY_ONLY = $msg("obsidianLiveSyncSettingTab.nameApplySettings");
                        const APPLY_AND_RESTART = uiText(
                            "Apply settings and restart obsidian",
                            "設定を適用して Obsidian を再起動"
                        );
                        const APPLY_AND_REBUILD = uiText(
                            "Apply settings and restart obsidian with red_flag_rebuild.md",
                            "設定を適用し、red_flag_rebuild.md で Obsidian を再起動して再構築"
                        );
                        const APPLY_AND_FETCH = uiText(
                            "Apply settings and restart obsidian with red_flag_fetch.md",
                            "設定を適用し、red_flag_fetch.md で Obsidian を再起動して取得"
                        );
                        const CANCEL = $msg("Cancel");
                        const enablesUnencryptedContent =
                            settingToApply.encrypt === true &&
                            settingToApply.acceptUnencryptedContent === true &&
                            !(this.settings.encrypt === true && this.settings.acceptUnencryptedContent === true);
                        const result = await this.core.confirm.askSelectStringDialogue(
                            enablesUnencryptedContent
                                ? uiText(
                                      "Accepting unencrypted content will be enabled. Third-party tools can add content without the E2EE passphrase. Anyone with database write access can inject plaintext. Content sent by this plug-in remains encrypted.",
                                      "暗号化されていない内容の受け入れが有効になります。サードパーティーのツールが E2EE のパスフレーズなしで内容を追加できます。データベースへの書き込み権限を持つ人は誰でも平文を挿入できます。受信時にのみ適用され、このプラグインから送信する内容は引き続き暗号化されます。"
                                  )
                                : uiText("Ready for apply the setting.", "設定を適用する準備ができました。"),
                            [APPLY_AND_RESTART, APPLY_ONLY, APPLY_AND_FETCH, APPLY_AND_REBUILD, CANCEL],
                            { defaultAction: APPLY_AND_RESTART }
                        );
                        if (
                            result == APPLY_ONLY ||
                            result == APPLY_AND_RESTART ||
                            result == APPLY_AND_REBUILD ||
                            result == APPLY_AND_FETCH
                        ) {
                            await this.services.setting.applyExternalSettings(settingToApply, true);
                            this.services.setting.clearUsedPassphrase();
                            if (result == APPLY_ONLY) {
                                this._log(`読み込んだ設定を適用しました。`, LOG_LEVEL_NOTICE);
                                return;
                            }
                            if (result == APPLY_AND_REBUILD) {
                                await this.core.rebuilder.scheduleRebuild();
                            }
                            if (result == APPLY_AND_FETCH) {
                                await this.core.rebuilder.scheduleFetch();
                            }
                            this.services.appLifecycle.performRestart();
                        }
                    });
                });
            }
        );
    }

    generateSettingForMarkdown(settings?: ObsidianLiveSyncSettings, keepCredential?: boolean): MarkdownSettings {
        const saveData = { ...(settings ? settings : this.settings) } as Partial<ObsidianLiveSyncSettings>;
        const credentialsIncluded = saveData.writeCredentialsForSettingSync || keepCredential === true;
        if (!credentialsIncluded) {
            omitManagedTurnProfilesFromMarkdown(saveData);
        }
        const includeCredentials = keepCredential === undefined ? undefined : credentialsIncluded;
        return createMarkdownSettings(saveData, includeCredentials);
    }

    async saveSettingToMarkdown(filename: string) {
        const saveData = this.generateSettingForMarkdown();
        if (!this.settings.writeCredentialsForSettingSync && hasManagedTurnSettings(this.settings)) {
            this._log(
                "When credential export is disabled, connection profiles are omitted. To share them, export the settings manually from the settings screen.",
                LOG_LEVEL_INFO
            );
        }
        const file = await this.core.storageAccess.isExists(filename);

        if (!file) {
            await this.core.storageAccess.ensureDir(filename);
            const initialContent = `このファイルにはSelf-hosted LiveSyncの設定がYAML形式で保存されています。
\`livesync-setting\`コードブロックの外には、自由にメモを追加できます。

このファイルの名前が\`livesync-setting\`ブロック内の"settingSyncFile"の値と一致すると、設定が変更されたときに通知されます。受信した設定を適用するかどうかを選択できます。ファイル名を変更すると、設定のバックアップとして保存できます。

このファイルでは、次のコマンドを実行できます。
- \`設定ファイルを読み込む\`（Parse setting file）: ファイルから設定を読み込みます。

認証情報の書き出しが無効な場合、接続プロファイルは含まれません。共有するには、設定画面から手動で設定を書き出してください。

**注意** 認証情報を書き込む設定を有効にしている場合は、このファイルの取り扱いに十分注意してください。


`;
            await this.core.storageAccess.writeFileAuto(
                filename,
                initialContent + SETTING_HEADER + "\n" + SETTING_FOOTER
            );
        }
        // if (!(file instanceof TFile)) {
        //     this._log(`Markdown Setting: ${filename} already exists as a folder`, LOG_LEVEL_NOTICE);
        //     return;
        // }

        const data = await this.core.storageAccess.readFileText(filename);
        const { preamble, body, postscript } = this.extractSettingFromWholeText(data);
        const newBody = stringifyYaml(saveData);

        if (newBody == body) {
            this._log("Markdown setting: Nothing had been changed", LOG_LEVEL_VERBOSE);
        } else {
            await this.core.storageAccess.writeFileAuto(
                filename,
                preamble + SETTING_HEADER + newBody + SETTING_FOOTER + postscript
            );
            this._log(`Markdown setting: ${filename} has been updated!`, LOG_LEVEL_VERBOSE);
        }
    }

    override onBindFunction(core: LiveSyncCore, services: InjectableServiceHub<ServiceContext>): void {
        services.appLifecycle.onInitialise.addHandler(this._everyOnloadStart.bind(this));
    }
}
