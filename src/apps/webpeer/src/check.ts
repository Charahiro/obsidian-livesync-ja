import { _activeDocument } from "@vrtmrz/livesync-commonlib/compat/common/coreEnvFunctions";
import { mount } from "svelte";
import { initialiseDisplayLanguage } from "./displayLanguage";
import { uiText } from "@/common/uiText";

import P2PCheck from "./P2PCheck.svelte";
import "./theme.css";
import "./check.css";

initialiseDisplayLanguage();
_activeDocument.title = uiText("P2P connection check · Self-hosted LiveSync", "P2P 接続テスト · Self-hosted LiveSync");
const app = mount(P2PCheck, {
    target: _activeDocument.getElementById("app")!,
});

export default app;
