<script lang="ts">
    import { onDestroy, onMount, tick } from "svelte";
    import type { GuestDialogProps } from "@/modules/services/LiveSyncUI/svelteDialog";
    import DialogHeader from "@/modules/services/LiveSyncUI/components/DialogHeader.svelte";
    import { $msg as translate } from "@/common/translation";
    import { uiText } from "@/common/uiText";
    import { ProgressFragment } from "@vrtmrz/obsidian-plugin-kit/progress";
    import type { DatabaseDiagnosticDialogOptions } from "@/serviceFeatures/databaseDiagnosticDialogTypes";
    import type {
        DatabaseDiagnosticOutput,
        DatabaseDiagnosticProgress,
    } from "@/serviceFeatures/databaseDiagnostics";
    import type { DiagnosticNameMode } from "@vrtmrz/livesync-commonlib/diagnostics";

    const { setResult, getInitialData }: GuestDialogProps<"close", DatabaseDiagnosticDialogOptions> = $props();
    let options = $state<DatabaseDiagnosticDialogOptions>();
    let phase = $state<"choice" | "running" | "result" | "failed">("choice");
    let nameMode = $state<DiagnosticNameMode>("pseudonym");
    let includeRemote = $state(true);
    let cancelling = $state(false);
    let output = $state<DatabaseDiagnosticOutput>();
    let selectedFormat = $state("");
    let actionStatus = $state("");
    let thisElement: HTMLDivElement;
    let progressHost = $state<HTMLDivElement>();
    let currentProgress: DatabaseDiagnosticProgress | undefined;
    let progressFragment: ProgressFragment | undefined;
    let lastProgressRender = 0;
    let progressTimer: ReturnType<typeof setTimeout> | undefined;
    let disposed = false;
    const selected = $derived(output?.artifacts.find((artifact) => artifact.format === selectedFormat));
    const title = $derived(
        options?.kind === "integrity" ? uiText("Inspect database integrity", "データベースの整合性を検査") : translate("Analyse database usage")
    );
    const statusText = $derived(
        output
            ? {
                  complete: uiText("Inspection completed. Review the findings and coverage before sharing.", "検査が完了しました。共有する前に検査結果と対象範囲を確認してください。"),
                  partial: uiText("Inspection partially completed. Some information could not be checked; review the reported reasons.", "検査が一部完了しました。確認できなかった項目の理由をレポートで確認してください。"),
                  failed: uiText("Inspection failed. The report records the available evidence and reasons.", "検査に失敗しました。取得できた情報と理由をレポートに記録しました。"),
                  cancelled: uiText("Inspection cancelled. The report contains only the evidence collected so far.", "検査を中止しました。レポートには、これまでに取得した情報だけが含まれます。"),
              }[output.status]
            : ""
    );
    onMount(() => {
        options = getInitialData?.();
        const modalContainer = thisElement.closest(".modal-container");
        const alreadyScoped = modalContainer?.classList.contains("sls-database-diagnostic-modal") ?? false;
        modalContainer?.classList.add("sls-database-diagnostic-modal");
        return () => {
            if (!alreadyScoped) modalContainer?.classList.remove("sls-database-diagnostic-modal");
        };
    });
    onDestroy(() => {
        disposed = true;
        clearTimeout(progressTimer);
        options?.cancel();
    });

    async function begin() {
        const diagnosticOptions = options;
        if (!diagnosticOptions || phase !== "choice") return;
        phase = "running";
        await tick();
        if (disposed) return;
        currentProgress = undefined;
        progressFragment = undefined;
        progressHost?.replaceChildren();
        updateProgress({
            phase: diagnosticOptions.kind === "usage" ? "usage" : "metadata",
            source: diagnosticOptions.kind === "integrity" ? "local" : undefined,
            processed: 0,
            elapsedMs: 0,
        });
        try {
            const result = await diagnosticOptions.run(
                nameMode,
                (progress) => {
                    if (!disposed) updateProgress(progress);
                },
                includeRemote
            );
            if (disposed) return;
            finishProgress(result.status);
            output = result;
            selectedFormat = result.artifacts[0].format;
            phase = "result";
        } catch {
            if (!disposed) phase = "failed";
        }
    }

    function finishProgress(status: DatabaseDiagnosticOutput["status"]) {
        if (status === "cancelled") progressFragment?.cancel();
        else progressFragment?.complete();
    }

    function updateProgress(progress: DatabaseDiagnosticProgress, force = false) {
        const host = progressHost;
        if (!host) return;
        const stageChanged =
            currentProgress?.phase !== progress.phase || currentProgress?.source !== progress.source;
        const stageFinished =
            progress.totalIsFinal !== false && progress.total !== undefined && progress.processed === progress.total;
        currentProgress = progress;
        const now = performance.now();
        if (!force && !stageChanged && !stageFinished && now - lastProgressRender < 100) {
            progressTimer ??= setTimeout(() => {
                progressTimer = undefined;
                if (!disposed && phase === "running" && currentProgress) updateProgress(currentProgress, true);
            }, 100 - (now - lastProgressRender));
            return;
        }
        clearTimeout(progressTimer);
        progressTimer = undefined;
        lastProgressRender = now;
        const phaseTitle =
            progress.phase === "usage" ? uiText("Reading revisions", "リビジョンを読み込んでいます") :
            progress.phase === "accounting" ? uiText("Calculating database usage", "データベースの使用量を計算しています") :
            progress.phase === "metadata" ? uiText("Metadata", "メタデータ") : uiText("Content", "内容");
        const sourceTitle = progress.source ? ` · ${progress.source}` : "";
        const unit = progress.phase === "usage" ? uiText("revisions", "リビジョン") :
            progress.phase === "accounting" ? uiText("items", "項目") : progress.phase === "metadata" ? uiText("documents", "ドキュメント") : uiText("groups", "グループ");
        const total = progress.total ?? 0;
        const note = `${(progress.elapsedMs / 1000).toFixed(1)} ${uiText("s elapsed", "秒経過")}${
            progress.totalIsFinal === false ? ` · ${uiText("Discovering revisions", "リビジョンを検索しています")}` : ""
        }`;
        if (stageChanged) {
            progressFragment?.complete();
            progressFragment = new ProgressFragment({
                value: progress.processed,
                total,
                title: `${phaseTitle}${sourceTitle}`,
                note,
                autoComplete: false,
                document: host.ownerDocument,
                formatNumeric: (snapshot) => `${snapshot.value} / ${currentProgress?.total === undefined ? "—" : snapshot.total} ${unit}`,
            });
            host.replaceChildren(progressFragment.fragment);
            return;
        }
        progressFragment?.update({ value: progress.processed, total, title: `${phaseTitle}${sourceTitle}`, note });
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
<div class="database-diagnostic" bind:this={thisElement} data-diagnostic-phase={phase}>
    {#if phase === "choice"}
        <p>{uiText("Pseudonyms include a public salt, so guessed paths can be checked. Original names include private filenames. Reports omit file contents and credentials.", "仮名には公開ソルトが含まれるため、推測したパスが一致するかを第三者が確認できます。元の名前には非公開のファイル名も含まれます。どちらの場合もファイル内容と認証情報はレポートに含まれません。")}</p>
        <p>
            {options?.kind === "usage"
                ? uiText("Read available local revisions and report their Chunk references. Settings are left unchanged.", "読み取れるローカルのリビジョンを調べ、参照しているチャンクを報告します。設定は変更しません。")
                : uiText("Inspect normal-file Metadata, current conflicts, and suspect content against the Vault. Remote inspection supports CouchDB. Older history is excluded; findings do not authorise deletion.", "通常ファイルのメタデータ、現在の競合、確認が必要な内容を Vault と照合します。リモート検査は CouchDB に対応しています。過去の履歴は対象外です。検査結果だけで削除の可否を判断しないでください。")}
        </p>
        <fieldset class="diagnostic-options">
            <legend>{uiText("Names in this report", "レポートで使用する名前")}</legend>
            <div class="diagnostic-option-list">
                <label>
                    <input type="radio" name="database-diagnostic-name-mode" value="pseudonym" bind:group={nameMode} />
                    <span>{uiText("Pseudonyms (recommended)", "仮名（推奨）")}</span>
                </label>
                <label>
                    <input type="radio" name="database-diagnostic-name-mode" value="original" bind:group={nameMode} />
                    <span>{uiText("Original names", "元の名前")}</span>
                </label>
            </div>
        </fieldset>
        {#if options?.kind === "integrity"}
            <label class="diagnostic-remote-choice">
                <input type="checkbox" bind:checked={includeRemote} />
                <span>{uiText("Include remote database", "リモートデータベースを含める")}</span>
            </label>
        {/if}
        <div class="diagnostic-controls">
            <button onclick={() => setResult("close")}>{translate("Cancel")}</button>
            <button class="mod-cta" disabled={!options} onclick={() => void begin()}>{uiText("Begin inspection", "検査を開始")}</button>
        </div>
    {:else if phase === "running"}
        <div class="diagnostic-progress" role="status" aria-live="polite" bind:this={progressHost}></div>
        {#if cancelling}
            <p role="status">{uiText("Cancelling inspection…", "検査を中止しています…")}</p>
        {/if}
        <button disabled={cancelling} onclick={() => { cancelling = true; options?.cancel(); }}>
            {uiText("Cancel inspection", "検査を中止")}
        </button>
    {:else if phase === "result" && output}
        <p role="status">{statusText}</p>
        <p>
            {output.nameMode === "pseudonym"
                ? uiText("This report uses temporary pseudonyms. Counts and relationships remain visible.", "このレポートでは一時的な仮名を使用しています。件数や項目間の関係は引き続き確認できます。")
                : uiText("This report contains original paths and identifiers. Review them before sharing.", "このレポートには元のパスと識別子が含まれます。共有する前に確認してください。")}
        </p>
        {#if options?.kind === "usage" && output.status !== "complete"}
            <p>{uiText("Partial Usage results are available as JSON so their coverage and reasons stay with the rows.", "使用量の集計が一部のみの場合、対象範囲や理由を各行のデータとともに残すため、JSON 形式で出力します。")}</p>
        {/if}
        <fieldset class="diagnostic-options">
            <legend>{uiText("Report format", "レポート形式")}</legend>
            <div class="diagnostic-option-list">
                {#each output.artifacts as artifact}
                    <label>
                        <input type="radio" name="database-diagnostic-format" value={artifact.format} bind:group={selectedFormat} />
                        <span>{artifact.format.toUpperCase()}</span>
                    </label>
                {/each}
            </div>
        </fieldset>
        <textarea readonly rows="16" aria-label={uiText("Diagnostic report", "診断レポート")} value={selected?.content ?? ""}></textarea>
        <p role="status">{actionStatus}</p>
        <div class="diagnostic-controls">
            <button onclick={(event) => void copyReport(event)}>{uiText("Copy report", "レポートをコピー")}</button>
            <button onclick={saveReport}>{uiText("Save report", "レポートを保存")}</button>
            <button onclick={() => setResult("close")}>{translate("Close")}</button>
        </div>
    {:else if phase === "failed"}
        <p role="status">{uiText("The inspection could not finish. Close this dialogue and try again after database startup.", "検査を完了できませんでした。この画面を閉じて、データベースの起動後に再試行してください。")}</p>
        <button onclick={() => setResult("close")}>{translate("Close")}</button>
    {/if}
</div>

<style>
    :global(.sls-database-diagnostic-modal .modal) {
        display: flex;
        flex-direction: column;
    }
    :global(.sls-database-diagnostic-modal .modal-title) { flex: 0 0 auto; }
    :global(.sls-database-diagnostic-modal .modal-content) {
        display: flex;
        flex-direction: column;
        min-height: 0;
    }
    :global(.sls-database-diagnostic-modal .modal-content > .dialog-host) {
        flex: 1 1 auto;
        min-height: 0;
    }
    .database-diagnostic {
        display: flex;
        flex: 1 1 auto;
        flex-direction: column;
        gap: var(--size-4-2);
        min-height: 0;
    }
    .database-diagnostic > :not(textarea) { flex: 0 0 auto; }
    p { margin: 0; }
    .diagnostic-options { border: 0; margin: 0; padding: 0; min-width: 0; }
    legend { padding: 0; margin-bottom: var(--size-4-2); }
    .diagnostic-option-list { display: flex; flex-wrap: wrap; gap: var(--size-4-2) var(--size-4-4); }
    .diagnostic-option-list label { display: flex; align-items: center; gap: var(--size-4-2); width: auto; min-height: 44px; cursor: pointer; }
    .database-diagnostic .diagnostic-option-list label > span { width: auto; }
    input[type="radio"] { margin: 0; flex: 0 0 auto; }
    .diagnostic-remote-choice { display: flex; align-items: center; gap: var(--size-4-2); min-height: 44px; cursor: pointer; }
    .database-diagnostic .diagnostic-remote-choice > span { width: auto; }
    input[type="checkbox"] { margin: 0; flex: 0 0 auto; }
    .diagnostic-controls { display: flex; flex: 0 0 auto; flex-wrap: wrap; justify-content: flex-end; gap: var(--size-4-2); }
    button { min-height: 44px; }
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
</style>
