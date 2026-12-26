import { describe, expect, it } from "vitest";
import { currentLang, setLang } from "./translation.ts";
import { uiFormat } from "./uiText.ts";

describe("uiFormat", () => {
    it("selects the requested language and inserts each value just once", ({ onTestFinished }) => {
        const previous = currentLang;
        onTestFinished(() => setLang(previous));
        const format = () => uiFormat("Revision {0} of {1}", "{1} のリビジョン {0}", 3, "a{0}-$&.md");
        setLang("ja");
        expect(format()).toBe("a{0}-$&.md のリビジョン 3");
        setLang("def");
        expect(format()).toBe("Revision 3 of a{0}-$&.md");
    });
});
