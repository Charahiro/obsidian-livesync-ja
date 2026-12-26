import { describe, expect, it } from "vitest";
import { auditUiSource } from "./auditUiText.ts";

const keys = new Set(["Cancel", "Please confirm"]);
function audit(source: string, extension = "ts") {
    return auditUiSource("src/Example." + extension, source, keys, keys);
}

describe("Japanese UI audit", () => {
    it("traces local choices, titles, and dynamic prompts to the original lines", () => {
        const result = audit(
            [
                'const apply = "Apply this change";',
                'const choices = [apply, $msg("Cancel")] as const;',
                'const title = "Settings changed";',
                "const message = `Check ${file} before continuing`;",
                "confirm.askSelectStringDialogue(message, choices, {title});",
            ].join("\n")
        ).sort();
        expect(result).toEqual([
            "src/Example.ts:1: Apply this change",
            "src/Example.ts:3: Settings changed",
            "src/Example.ts:4: Check before continuing",
        ]);
    });
    it("checks actionable notifications and progress without flagging diagnostic logs or keys", () => {
        const result = audit(`
            Logger("Internal diagnostic", LOG_LEVEL_VERBOSE);
            Logger("Cannot continue", ok ? LOG_LEVEL_NOTICE : LOG_LEVEL_VERBOSE, "ignore-key");
            new Notice("Copy succeeded");
            const p = this._progress("Scanning", level);
            p.log("Reading files");
            noticeGroups.setItem(group, "result", { message: "Finished" });
            button.setAttribute("aria-label", "Choose file");
            button.setAttribute("class", "choose-file");
            const level = show ? LOG_LEVEL_NOTICE : LOG_LEVEL_INFO;
            log("Conditionally displayed", level);
        `);
        expect(result.map((line) => line.split(": ").pop())).toEqual([
            "Cannot continue",
            "Copy succeeded",
            "Scanning",
            "Reading files",
            "Finished",
            "Choose file",
            "Conditionally displayed",
        ]);
    });
    it("reads Svelte text, dynamic labels, local variables, and accessible names", () => {
        const result = audit(
            `<script lang="ts">const hint: string = "Try again";</script>
            <!-- Ignore examples here -->
            <button aria-label="Show settings">{ok ? "Open" : hint}</button>
            <input placeholder="Your name" />
            <strong>Continue</strong>
            <InfoNote message="Please confirm" />
            <button>{uiText("Confirm", "確認")}</button>
            <style>button { color: red; }</style>`,
            "svelte"
        );
        expect(result.map((line) => line.split(": ").pop()).sort()).toEqual([
            "Continue",
            "Open",
            "Show settings",
            "Try again",
            "Your name",
        ]);
    });
    it("rejects dropped values, missing links, and stale translations", () => {
        expect(audit('uiFormat("Copy {0}", "コピー", file);')).toHaveLength(1);
        expect(audit('uiText("Press {HERE}", "クリック");')).toHaveLength(1);
        expect(audit('uiText("Cancel", "キャンセル");')).toHaveLength(1);
        expect(audit('uiText("Confirm", "Confirm");')).toHaveLength(1);
        expect(audit('uiFormat("{0} of {1}", "{1} の {0}", first, second);')).toEqual([]);
    });
    it("distinguishes a raw label from a translated key, and respects lexical scope", () => {
        expect(
            audit(`
            const title = "Internal name";
            function show() {
                const title = $msg("Cancel");
                el.setText(title);
                el.setText("Cancel");
                el.createEl("div", { cls: "example-row", text: "同期" });
            }
        `)
        ).toEqual(["src/Example.ts:6: Cancel"]);
    });
});
