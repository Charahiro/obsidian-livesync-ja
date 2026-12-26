<script lang="ts">
    import { uiText } from "@/common/uiText";
    import { logs } from "./WebPeerLogs";
    import BrowserP2PTransportSettings from "@/apps/browser/BrowserP2PTransportSettings.svelte";
    import P2PReplicatorPane from "@/features/P2PSync/P2PReplicator/P2PReplicatorPane.svelte";
    import { onMount, tick } from "svelte";
    import { WebPeerRuntime } from "./WebPeerRuntime";

    const runtime = new WebPeerRuntime();
    const synchronised = runtime.start();
    let elP: HTMLDivElement;
    let statusLine = $state(runtime.statusLine.value);

    onMount(() => {
        const onStatusLineChanged = (line: { readonly value: string }) => {
            statusLine = line.value;
        };
        runtime.statusLine.onChanged(onStatusLineChanged);
        const unsubscribeLogs = logs.subscribe(() => {
            void tick().then(() => elP?.scrollTo({ top: elP.scrollHeight }));
        });
        return () => {
            runtime.statusLine.offChanged(onStatusLineChanged);
            unsubscribeLogs();
            void runtime.shutdown();
        };
    });
</script>

<svelte:head>
    <meta name="theme-color" content="#12233f" />
</svelte:head>

<main class="webpeer-shell">
    <header class="webpeer-header">
        <div class="brand-lockup">
            <span class="brand-mark" aria-hidden="true"><span></span></span>
            <span>
                <small>Self-hosted LiveSync</small>
                <strong>WebPeer</strong>
                <span class="brand-description">{uiText("A browser-hosted peer for temporary P2P transfers.", "一時的な P2P 転送に使うブラウザー上のピアです。")}</span>
            </span>
        </div>

        <a
            class="connection-check-link"
            href="./check.html"
            aria-label={uiText("Try the P2P connection check", "P2P 接続をテスト")}
        >
            <span class="check-mark" aria-hidden="true">◇</span>
            <span>
                <small>{uiText("Disposable connectivity check", "一時的な接続テスト")}</small>
                <strong>{uiText("Try the P2P connection check", "P2P 接続をテスト")}</strong>
            </span>
            <span class="check-arrow" aria-hidden="true">→</span>
        </a>
    </header>

    <div class="workspace-grid">
        <section class="workspace-card control-card" aria-label={uiText("WebPeer controls", "WebPeer の操作")}>
            <div class="panel-meta">
                <p>{uiText("Browser peer controls", "ブラウザー側のピアの操作")}</p>
                <span>{uiText("Stored in this browser", "このブラウザーに保存")}</span>
            </div>

            {#await synchronised then activeRuntime}
                <P2PReplicatorPane host={activeRuntime.paneHost}></P2PReplicatorPane>
                <BrowserP2PTransportSettings host={activeRuntime.paneHost} />
            {:catch error}
                <div class="runtime-error" role="alert">
                    <strong>{uiText("WebPeer could not start", "WebPeer を起動できませんでした")}</strong>
                    <p>{error instanceof Error ? error.message : String(error)}</p>
                </div>
            {/await}
        </section>

        <aside class="workspace-card log-card" aria-labelledby="activity-heading">
            <header class="log-header">
                <div>
                    <p class="section-kicker">{uiText("Live diagnostics", "リアルタイム診断")}</p>
                    <h2 id="activity-heading">{uiText("Activity log", "アクティビティログ")}</h2>
                </div>
                <div class="status-pill" aria-live="polite">
                    <span aria-hidden="true"></span>
                    {statusLine || uiText("Initialising", "初期化中")}
                </div>
            </header>

            <div
                class="logslist"
                bind:this={elP}
                role="log"
                aria-label={uiText("WebPeer activity log", "WebPeer のアクティビティログ")}
            >
                {#if $logs.length === 0}
                    <p class="empty-log">{uiText("Waiting for peer activity.", "ピアの動作を待っています。")}</p>
                {:else}
                    {#each $logs as log}
                        <p class="log-entry">{log}</p>
                    {/each}
                {/if}
            </div>
        </aside>
    </div>

    <footer class="webpeer-footer">
        {uiText("WebPeer is experimental browser software. Keep this page open while it is connected or transferring changes.", "WebPeer は実験的なブラウザーアプリです。接続中や変更の転送中は、このページを開いたままにしてください。")}
    </footer>
</main>
