<script lang="ts">
    import { onDestroy, onMount } from "svelte";
    import type { GuestDialogProps } from "@/modules/services/LiveSyncUI/svelteDialog";
    import DialogHeader from "@/modules/services/LiveSyncUI/components/DialogHeader.svelte";
    import { $msg as translate } from "@/common/translation";
    import { uiText } from "@/common/uiText";
    import type {
        DiagnosticFileCandidate,
        DiagnosticFileLookupDialogOptions,
        DiagnosticFileLookupResult,
    } from "@/serviceFeatures/diagnosticFileLookupTypes";
    import type { DatabaseDiagnosticOutput } from "@/serviceFeatures/databaseDiagnostics";

    const { setResult, getInitialData }: GuestDialogProps<"close", DiagnosticFileLookupDialogOptions> = $props();
    let options = $state<DiagnosticFileLookupDialogOptions>();
    let phase = $state<"input" | "running" | "results" | "report">("input");
    let token = $state("");
    let completedToken = $state<string>();
    let processed = $state(0);
    let cancelling = $state(false);
    let preparingReport = $state(false);
    let lookupResult = $state<DiagnosticFileLookupResult>();
    let output = $state<DatabaseDiagnosticOutput>();
    let selectedFormat = $state("");
    let actionStatus = $state("");
    let thisElement: HTMLDivElement;
    let disposed = false;
    const title = uiText("Find a file from a report pseudonym", "レポートの仮名からファイルを検索");
    const selected = $derived(output?.artifacts.find((artifact) => artifact.format === selectedFormat));
    const lookupStatus = $derived.by(() => {
        if (phase === "running") {
            return cancelling
                ? uiText("Cancelling local search. Checked ${COUNT} entries.", "ローカル検索を中止しています。確認済みの項目は ${COUNT} 件です。").replace("${COUNT}", `${processed}`)
                : uiText("Checked ${COUNT} local entries.", "ローカルの項目を ${COUNT} 件確認しました。").replace("${COUNT}", `${processed}`);
        }
        if (!lookupResult) return "";
        if (!lookupResult.valid) return uiText("Enter a valid report path pseudonym.", "レポートに記載された有効なパスの仮名を入力してください。");
        if (lookupResult.status === "cancelled") return uiText("Search cancelled. Matches found so far are shown.", "検索を中止しました。これまでに見つかった項目を表示します。");
        if (lookupResult.candidates.length === 0) {
            return uiText("No matches were found in current Vault paths or current local Metadata. Older history and remote-only files are not searched.", "現在の Vault のパスとローカルのメタデータに一致する項目はありません。過去の履歴やリモートにしかないファイルは検索対象外です。");
        }
        return uiText("Found ${COUNT} local matches.", "ローカルで ${COUNT} 件の一致が見つかりました。").replace("${COUNT}", `${lookupResult.candidates.length}`);
    });

    onMount(() => {
        options = getInitialData?.();
        const modalContainer = thisElement.closest(".modal-container");
        const alreadyScoped = modalContainer?.classList.contains("sls-diagnostic-file-lookup-modal") ?? false;
        modalContainer?.classList.add("sls-diagnostic-file-lookup-modal");
        return () => {
            if (!alreadyScoped) modalContainer?.classList.remove("sls-diagnostic-file-lookup-modal");
        };
    });

    onDestroy(() => {
        disposed = true;
        options?.cancel();
    });

    async function findFiles(event?: SubmitEvent) {
        event?.preventDefault();
        const dialogOptions = options;
        if (!dialogOptions || phase === "running" || preparingReport) return;
        phase = "running";
        cancelling = false;
        processed = 0;
        lookupResult = undefined;
        completedToken = undefined;
        output = undefined;
        actionStatus = "";
        const searchedToken = token;
        try {
            const result = await dialogOptions.find(searchedToken, (count) => {
                if (!disposed) processed = count;
            });
            if (disposed) return;
            lookupResult = result;
            completedToken = result.valid ? searchedToken : undefined;
            phase = result.valid ? "results" : "input";
        } catch {
            if (!disposed) {
                completedToken = undefined;
                phase = "input";
                actionStatus = uiText("The local search could not finish.", "ローカル検索を完了できませんでした。");
            }
        }
    }

    function updateToken(event: Event) {
        token = (event.currentTarget as HTMLInputElement).value;
        if (phase === "results") {
            lookupResult = undefined;
            completedToken = undefined;
            phase = "input";
            actionStatus = "";
        }
    }

    function cancelSearch() {
        cancelling = true;
        options?.cancel();
    }

    async function openCandidate(candidate: DiagnosticFileCandidate) {
        if (!options?.openFile || !candidate.storageExists) return;
        try {
            await options.openFile(candidate.path);
        } catch {
            actionStatus = uiText("The file could not be opened.", "ファイルを開けませんでした。");
        }
    }

    async function prepareReport(candidate: DiagnosticFileCandidate) {
        const reportToken = completedToken;
        if (!options || !reportToken || preparingReport || phase !== "results") return;
        preparingReport = true;
        actionStatus = "";
        try {
            const report = await options.prepareReport(candidate, reportToken);
            if (disposed) return;
            output = report;
            selectedFormat = report.artifacts[0]?.format ?? "";
            phase = "report";
        } catch {
            if (!disposed) actionStatus = uiText("The follow-up report could not be prepared.", "追加レポートを作成できませんでした。");
        } finally {
            if (!disposed) preparingReport = false;
        }
    }

    async function copyReport(event: MouseEvent) {
        if (!selected) return;
        const owner = (event.currentTarget as HTMLElement).ownerDocument.defaultView;
        try {
            await owner?.navigator.clipboard.writeText(selected.content);
            actionStatus = uiText("Report copied.", "レポートをコピーしました。");
        } catch {
            actionStatus = uiText("Copy failed. Select the report text and copy it manually.", "コピーできませんでした。レポートのテキストを選択して手動でコピーしてください。");
        }
    }

    function saveReport(event: MouseEvent) {
        if (!selected) return;
        const document = (event.currentTarget as HTMLElement).ownerDocument;
        const url = URL.createObjectURL(new Blob([selected.content], { type: "text/plain;charset=utf-8" }));
        const link = document.createElement("a");
        link.href = url;
        link.download = selected.filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        actionStatus = uiText("Download requested. You can also copy the report if downloads are unavailable on this device.", "ダウンロードを要求しました。この端末でダウンロードできない場合はレポートをコピーしてください。");
    }
</script>

<DialogHeader {title} />
<div class="diagnostic-file-lookup" bind:this={thisElement} data-diagnostic-phase={phase}>
    {#if phase !== "report"}
        {#if phase !== "results"}
            <p>
                {uiText("Search current Vault paths and current local Metadata only. Older history and remote-only files are not searched.", "現在の Vault のパスとローカルのメタデータだけを検索します。過去の履歴やリモートにしかないファイルは検索しません。")}
            </p>
            <p>
                {uiText("The lookup does not read file contents or contact a remote database. Follow-up reports include current conflicts and merge bases.", "検索時にファイルの内容を読み取ったり、リモートデータベースに接続したりすることはありません。追加レポートには現在の競合とマージの共通祖先が含まれます。")}
            </p>
        {/if}

        <form class="lookup-form" onsubmit={findFiles}>
            <label for="diagnostic-file-lookup-token">{uiText("Report path pseudonym", "レポート内のパスの仮名")}</label>
            <input
                id="diagnostic-file-lookup-token"
                type="text"
                autocomplete="off"
                autocapitalize="off"
                spellcheck="false"
                disabled={phase === "running" || preparingReport}
                value={token}
                oninput={updateToken}
            />
            <div class="lookup-controls">
                <button
                    type="submit"
                    class="mod-cta"
                    disabled={!options || phase === "running" || preparingReport}
                >
                    {uiText("Find file", "ファイルを検索")}
                </button>
                {#if phase === "running"}
                    <button type="button" disabled={cancelling} onclick={cancelSearch}>{translate("Cancel")}</button>
                {/if}
                <button type="button" onclick={() => setResult("close")}>{translate("Close")}</button>
            </div>
        </form>
    {:else if completedToken}
        <p class="report-token"><span>{uiText("Report path pseudonym", "レポート内のパスの仮名")}</span>: <code>{completedToken}</code></p>
    {/if}

    {#if phase === "input" && actionStatus}
        <p role="status">{actionStatus}</p>
    {/if}

    {#if phase === "running"}
        <p role="status" aria-live="polite">{lookupStatus}</p>
    {:else if phase === "input" && lookupResult?.valid === false}
        <p role="status">{lookupStatus}</p>
    {:else if phase === "results" && lookupResult?.valid}
        <p role="status" aria-live="polite">{lookupStatus}</p>
        {#if lookupResult.candidates.length > 0}
            <ul class="lookup-candidates">
                {#each lookupResult.candidates as candidate}
                    <li
                        data-diagnostic-candidate="true"
                        data-document-id={candidate.documentId}
                        data-source={candidate.source}
                        data-storage-exists={candidate.storageExists}
                    >
                        <div class="candidate-details">
                            <strong>{candidate.path}</strong>
                            <dl>
                                <dt>{uiText("Source", "情報源")}</dt>
                                <dd>{candidate.source === "metadata" ? uiText("Metadata", "メタデータ") : uiText("Vault", "保管庫（Vault）")}</dd>
                                <dt>{uiText("Metadata document ID", "メタデータのドキュメント ID")}</dt>
                                <dd>{candidate.documentId ?? uiText("No current Metadata document", "現在のメタデータに該当するドキュメントはありません")}</dd>
                                <dt>{uiText("Current Vault file", "現在の Vault ファイル")}</dt>
                                <dd>{candidate.storageExists ? uiText("Present", "あり") : uiText("Missing", "なし")}</dd>
                            </dl>
                        </div>
                        <div class="candidate-controls">
                            <button
                                type="button"
                                disabled={!options?.openFile || !candidate.storageExists || preparingReport}
                                onclick={() => void openCandidate(candidate)}
                            >
                                {uiText("Open file", "ファイルを開く")}
                            </button>
                            <button
                                type="button"
                                class="mod-cta"
                                disabled={preparingReport}
                                onclick={() => void prepareReport(candidate)}
                            >
                                {uiText("Prepare follow-up report", "追加レポートを作成")}
                            </button>
                        </div>
                    </li>
                {/each}
            </ul>
        {/if}
        <p role="status">{preparingReport ? uiText("Preparing follow-up report…", "追加レポートを作成しています…") : actionStatus}</p>
    {:else if phase === "report" && output}
        <p role="status">{uiText("This report uses pseudonyms. Review its coverage before sharing.", "このレポートでは仮名を使用しています。共有する前に対象範囲を確認してください。")}</p>
        <fieldset class="report-formats">
            <legend>{uiText("Report format", "レポート形式")}</legend>
            <div class="format-options">
                {#each output.artifacts as artifact}
                    <label>
                        <input type="radio" name="diagnostic-file-report-format" value={artifact.format} bind:group={selectedFormat} />
                        <span>{artifact.format.toUpperCase()}</span>
                    </label>
                {/each}
            </div>
        </fieldset>
        <textarea readonly rows="16" aria-label={uiText("Diagnostic report", "診断レポート")} value={selected?.content ?? ""}></textarea>
        <p role="status">{actionStatus}</p>
        <div class="lookup-controls">
            <button type="button" onclick={(event) => void copyReport(event)}>{uiText("Copy report", "レポートをコピー")}</button>
            <button type="button" onclick={saveReport}>{uiText("Save report", "レポートを保存")}</button>
            <button type="button" onclick={() => { output = undefined; phase = "results"; }}>{uiText("Back to matches", "検索結果に戻る")}</button>
            <button type="button" onclick={() => setResult("close")}>{translate("Close")}</button>
        </div>
    {/if}
</div>

<style>
    :global(.sls-diagnostic-file-lookup-modal .modal) {
        display: flex;
        flex-direction: column;
    }
    :global(.sls-diagnostic-file-lookup-modal .modal-title) { flex: 0 0 auto; }
    :global(.sls-diagnostic-file-lookup-modal .modal-content) {
        display: flex;
        flex-direction: column;
        min-height: 0;
    }
    :global(.sls-diagnostic-file-lookup-modal .modal-content > .dialog-host) {
        flex: 1 1 auto;
        min-height: 0;
    }
    .diagnostic-file-lookup {
        display: flex;
        flex: 1 1 auto;
        flex-direction: column;
        gap: var(--size-4-2);
        min-height: 0;
    }
    .diagnostic-file-lookup > p,
    .diagnostic-file-lookup form,
    .lookup-controls,
    .candidate-controls,
    .report-formats { flex: 0 0 auto; }
    p { margin: 0; }
    .lookup-form { display: flex; flex-direction: column; gap: var(--size-4-2); }
    .lookup-form label { min-height: 24px; }
    .lookup-form input { width: 100%; min-height: 44px; }
    .lookup-controls,
    .candidate-controls {
        display: flex;
        flex-wrap: wrap;
        justify-content: flex-end;
        gap: var(--size-4-2);
    }
    .diagnostic-file-lookup button { min-height: 44px; max-width: 100%; margin-left: 0; white-space: normal; }
    .candidate-controls { min-width: 0; max-width: 100%; }
    .lookup-candidates {
        display: flex;
        flex: 1 1 auto;
        flex-direction: column;
        gap: var(--size-4-2);
        min-height: 0;
        margin: 0;
        overflow: auto;
        padding: 0;
        list-style: none;
    }
    .lookup-candidates li {
        display: flex;
        flex: 0 0 auto;
        flex-wrap: wrap;
        min-width: 0;
        align-items: flex-start;
        justify-content: space-between;
        gap: var(--size-4-2);
        border: 1px solid var(--background-modifier-border);
        border-radius: var(--radius-m);
        padding: var(--size-4-2);
    }
    .candidate-details { flex: 1 1 18rem; min-width: 0; }
    .candidate-details strong { display: block; overflow-wrap: anywhere; }
    dl { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: var(--size-4-1) var(--size-4-2); margin: var(--size-4-2) 0 0; }
    dt { font-weight: var(--font-semibold); }
    dd { min-width: 0; margin: 0; overflow-wrap: anywhere; }
    .report-formats { border: 0; margin: 0; padding: 0; min-width: 0; }
    .report-token { overflow-wrap: anywhere; }
    .report-token code { white-space: normal; }
    legend { padding: 0; margin-bottom: var(--size-4-2); }
    .format-options { display: flex; flex-wrap: wrap; gap: var(--size-4-2) var(--size-4-4); }
    .format-options label { display: flex; align-items: center; gap: var(--size-4-2); width: auto; min-height: 44px; cursor: pointer; }
    .diagnostic-file-lookup .format-options label > span { width: auto; }
    input[type="radio"] { margin: 0; flex: 0 0 auto; }
    textarea {
        flex: 1 1 auto;
        min-height: 0;
        overflow: auto;
        width: 100%;
        resize: vertical;
        font-family: var(--font-monospace);
        font-size: var(--font-ui-small);
    }
    :global(body.is-mobile) textarea { max-height: 25vh; }
    @media (max-width: 480px) {
        dl { grid-template-columns: minmax(0, 1fr); }
    }
</style>
