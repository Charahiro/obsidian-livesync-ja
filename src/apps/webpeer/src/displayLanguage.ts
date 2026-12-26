import { _activeDocument, setGetLanguage } from "@vrtmrz/livesync-commonlib/compat/common/coreEnvFunctions";
import { setLang } from "@/common/translation";

/** WebPeer has no Obsidian host to provide the display language. */
export function initialiseDisplayLanguage() {
    const language = /^ja(?:-|$)/i.test(navigator.language) ? "ja" : "en";
    // Settings reloads resolve the automatic language again after the first render.
    setGetLanguage(() => language);
    setLang("");
    _activeDocument.documentElement.lang = language;
}
