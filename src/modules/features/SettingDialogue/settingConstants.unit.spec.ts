import { afterEach, describe, expect, it } from "vitest";

import { setLang } from "@/common/translation";
import { getConfig, getConfName, localiseUnkeyedSettingsText } from "./settingConstants";

describe("setting manifest labels", () => {
    afterEach(() => setLang("def"));

    it("renders names and descriptions in the selected display language", () => {
        setLang("zh-tw");

        expect(getConfName("liveSync")).toBe("同步模式");
        expect(getConfName("chunkSplitterVersion")).toBe("Chunk 切分方式");
        expect(getConfig("couchDB_URI")).toMatchObject({ name: "伺服器 URI" });
        expect(getConfig("encrypt")).toMatchObject({
            name: "端對端加密",
            desc: "加密遠端資料庫中的內容。如果你使用外掛的同步功能，建議啟用此選項。",
        });
    });

    it("leaves English untouched, so that the catalogue key and its English value stay interchangeable", () => {
        expect(getConfName("liveSync")).toBe("Sync Mode");
        expect(getConfig("encrypt")).toMatchObject({
            name: "End-to-End Encryption",
            desc: "Encrypt contents on the remote database. If you use the plugin's synchronization feature, enabling this is recommended.",
        });
    });

    it("renders LiveSync provisional settings in Japanese", () => {
        setLang("ja");

        expect(getConfName("batchSaveInLiveSync")).toBe("LiveSync モードでデータベース更新をバッチ処理");
        expect(getConfName("syncGuardEnabled")).toBe("SyncGuard を有効化");
    });

    it("uses the Commonlib label when the selected language has no translation", () => {
        setLang("es");

        expect(getConfName("chunkSplitterVersion")).toBe("Chunk Splitter");
    });

    it("uses source-owned Japanese wording only for upstream labels without catalogue keys", () => {
        setLang("def");
        expect(localiseUnkeyedSettingsText("Selector")).toBe("Selector");

        setLang("ja");

        expect(getConfName("chunkSplitterVersion")).toBe("チャンクスプリッター");
        expect(getConfig("showStatusOnEditor")).toMatchObject({
            name: "ステータスをエディタ内に表示",
            desc: "Obsidianの再起動が必要です。",
        });
        expect(localiseUnkeyedSettingsText("Selector")).toBe("選択ルール");
        expect(localiseUnkeyedSettingsText("Scan for Broken files")).toBe("破損ファイルをスキャン");
    });

    it("covers visible Commonlib settings that have no LiveSync catalogue key", () => {
        setLang("ja");

        expect(getConfig("keepReplicationActiveInBackground")).toMatchObject({
            name: "バックグラウンドでもレプリケーションを継続する",
            desc: "デスクトップ専用。バッテリー消費とネットワーク通信量が増加します。",
        });
        expect(getConfig("allowSleepDuringSynchronisation")).toMatchObject({
            name: "同期中のスリープを許可",
        });
        expect(getConfig("allowSleepDuringSynchronisationOnDesktop")).toMatchObject({
            name: "デスクトップで同期中のスリープを許可",
        });
        expect(getConfig("enableDebugTools")).toMatchObject({
            name: "開発者向けデバッグツールを有効化（利用可能な場合）。",
        });
        expect(getConfig("E2EEAlgorithm")).toMatchObject({
            name: "エンドツーエンド暗号化アルゴリズム",
        });
        expect(getConfig("processSizeMismatchedFiles")).toMatchObject({
            name: "破損していると思われるファイルも処理する",
        });
        expect(getConfig("maxMTimeForReflectEvents")).toMatchObject({
            name: "ファイルイベントを反映する最大ファイル更新日時",
        });
    });
});
