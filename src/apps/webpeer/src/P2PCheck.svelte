<script lang="ts">
    import { uiText, uiFormat } from "@/common/uiText";
    import { $msg as translateMessage } from "@/common/translation";
    import type { P2PServerInfo } from "@vrtmrz/livesync-commonlib/compat/replication/trystero/TrysteroReplicatorP2PServer";
    import qrcode from "qrcode-generator";
    import { onDestroy, onMount, tick } from "svelte";
    import { isTimeBoundSetupURIUsableNow } from "@vrtmrz/livesync-commonlib/setup-uri";

    import {
        generateP2PCheckSetup,
        resolveLocalP2PCheckRelayOverride,
        type GeneratedP2PCheckSetup,
        type P2PCheckTarget,
    } from "./P2PCheckSetup";
    import { P2PCheckSession } from "./P2PCheckSession";
    import {
        EMPTY_P2P_CHECK_DIAGNOSTICS,
        P2P_CHECK_OBSERVATION_MILLISECONDS,
        captureP2PAdditionalCheckBaseline,
        countActiveP2PConnections,
        deriveP2PAdditionalCheckProgress,
        deriveP2PCheckOutcome,
        type P2PAdditionalCheckBaseline,
        type P2PAdditionalCheckOutcome,
        type P2PCheckOutcome,
    } from "./P2PCheckState";

    const OUTCOME_COPY: Record<
        P2PCheckOutcome,
        { readonly title: string; readonly body: string; readonly tone: string }
    > = {
        idle: {
            title: uiText("Not monitoring yet", "監視はまだ開始していません"),
            body: uiText("Prepare the reference peer, then start monitoring before opening the Setup URI on the target device.", "ブラウザー側のピアを準備し、監視を開始してから対象端末でセットアップ URI を開いてください。"),
            tone: "neutral",
        },
        waiting: {
            title: uiText("Waiting for the device", "端末を待っています"),
            body: uiText("The browser reference peer is ready. Keep this page open and complete setup in the empty test Vault.", "ブラウザー側のピアの準備ができました。このページを開いたまま、空のテスト用 Vault でセットアップを完了してください。"),
            tone: "neutral",
        },
        connecting: {
            title: uiText("Negotiating a connection", "接続を交渉中"),
            body: uiText("A WebRTC connection attempt is in progress. The counters can increase more than once during negotiation.", "WebRTC 接続を試みています。交渉中にカウンターが複数回増えることがあります。"),
            tone: "progress",
        },
        retrying: {
            title: uiText("An attempt failed; waiting for a retry", "接続に失敗しました。再試行を待っています"),
            body: uiText("A failed attempt is not final. Leave both peers open because a later retry can still succeed.", "再試行で接続できる場合があるため、両方のピアを開いたままにしてください。"),
            tone: "warning",
        },
        connected: {
            title: uiText("P2P connection observed", "P2P 接続を確認しました"),
            body: uiText("This browser and the target device established at least one WebRTC connection. This checks connectivity, not note synchronisation.", "このブラウザーと対象端末の間で WebRTC 接続が 1 回以上成立しました。ノートの同期は検証していません。"),
            tone: "success",
        },
        inconclusive: {
            title: uiText("No P2P connection observed", "P2P 接続を確認できませんでした"),
            body: uiText("No successful connection was seen during the observation period. Repeat the check on the networks you intend to use; if it remains unsuccessful, CouchDB is the more predictable choice.", "監視期間中に接続は成立しませんでした。実際に使用するネットワークで再度テストしてください。接続できない場合は CouchDB の方が安定した選択肢です。"),
            tone: "warning",
        },
        error: {
            title: uiText("The browser monitor could not start", "ブラウザーで監視を開始できませんでした"),
            body: uiText("Check browser support, the secure-context requirement, and access to the signalling relay, then start a fresh check.", "ブラウザーの対応状況、安全なコンテキストの要件、シグナリングリレーへのアクセスを確認し、新しいテストを開始してください。"),
            tone: "error",
        },
    };

    const ADDITIONAL_OUTCOME_COPY: Record<
        P2PAdditionalCheckOutcome,
        { readonly title: string; readonly body: string; readonly tone: string }
    > = {
        waiting: {
            title: uiText("Waiting for another device", "別の端末を待っています"),
            body: uiText("The same Setup URI is ready. Keep the browser and first device open while another empty Vault joins.", "同じセットアップ URI を使用できます。ブラウザーと最初の端末を開いたまま、別の空の Vault で参加してください。"),
            tone: "neutral",
        },
        negotiating: {
            title: uiText("New connection activity observed", "新しい接続の動きを検出しました"),
            body: uiText("The counters or active connections changed. Waiting for both a new successful state and another simultaneous active connection.", "カウンターまたは接続状況が変化しました。新たな接続の成功と同時接続数の増加の両方を待っています。"),
            tone: "progress",
        },
        connected: {
            title: uiText("An additional connection was observed", "追加の接続を確認しました"),
            body: uiText("The browser gained another simultaneous active WebRTC connection after this attempt began.", "この試行を開始してから、ブラウザーで同時に有効な WebRTC 接続が増えました。"),
            tone: "success",
        },
        inconclusive: {
            title: uiText("Another device was not identified", "別の端末を確認できませんでした"),
            body: uiText("The same-room baseline did not produce both signals during this observation period. Use a fresh check for a clean per-device result.", "監視期間中に同じルームで必要な 2 つの変化を確認できませんでした。端末別の結果を得るには新しいテストを開始してください。"),
            tone: "warning",
        },
    };

    interface AdditionalDeviceAttempt {
        readonly baseline: P2PAdditionalCheckBaseline;
        readonly startedAtElapsedMilliseconds: number;
    }

    let target = $state<P2PCheckTarget>("desktop");
    let setup = $state<GeneratedP2PCheckSetup>();
    let qrDataURL = $state("");
    let preparing = $state(false);
    let preparationError = $state("");
    let monitorStarting = $state(false);
    let monitorActive = $state(false);
    let monitorError = $state("");
    let status = $state<P2PServerInfo>();
    let elapsedMilliseconds = $state(0);
    let copied = $state<"uri" | "passphrase">();
    let copyError = $state("");
    let currentTime = $state(Date.now());
    let freshCheckStarting = $state(false);
    let additionalDeviceAttempt = $state<AdditionalDeviceAttempt>();

    let session: P2PCheckSession | undefined;
    let setupCard = $state<HTMLElement>();
    let setupHeading = $state<HTMLHeadingElement>();
    let elapsedTimer: ReturnType<typeof setInterval> | undefined;
    let copyTimer: ReturnType<typeof setTimeout> | undefined;
    let monitorStartedAt = 0;

    let diagnostics = $derived(status?.diag ?? EMPTY_P2P_CHECK_DIAGNOSTICS);
    let outcome = $derived(
        deriveP2PCheckOutcome(
            diagnostics,
            monitorActive,
            elapsedMilliseconds,
            monitorError !== ""
        )
    );
    let outcomeCopy = $derived(OUTCOME_COPY[outcome]);
    let activeConnections = $derived(countActiveP2PConnections(diagnostics));
    let observationSeconds = $derived(
        Math.floor(P2P_CHECK_OBSERVATION_MILLISECONDS / 1_000)
    );
    let elapsedSeconds = $derived(Math.floor(elapsedMilliseconds / 1_000));
    let targetLabel = $derived(target === "desktop" ? translateMessage("desktop") : uiText("mobile", "モバイル"));
    let setupURIUsable = $derived(
        setup !== undefined && currentTime >= 0 && isTimeBoundSetupURIUsableNow(setup.setupURIUsableUntil)
    );
    let remainingMinutes = $derived(
        setup ? Math.max(0, Math.ceil((setup.setupURIUsableUntil - currentTime) / 60_000)) : 0
    );
    let additionalElapsedMilliseconds = $derived(
        additionalDeviceAttempt
            ? Math.max(
                  0,
                  elapsedMilliseconds -
                      additionalDeviceAttempt.startedAtElapsedMilliseconds
              )
            : 0
    );
    let additionalElapsedSeconds = $derived(
        Math.floor(additionalElapsedMilliseconds / 1_000)
    );
    let additionalProgress = $derived(
        additionalDeviceAttempt
            ? deriveP2PAdditionalCheckProgress(
                  diagnostics,
                  additionalDeviceAttempt.baseline,
                  additionalElapsedMilliseconds
              )
            : undefined
    );
    let additionalOutcomeCopy = $derived(
        additionalProgress
            ? ADDITIONAL_OUTCOME_COPY[additionalProgress.outcome]
            : undefined
    );

    function createQRCodeDataURL(setupURI: string): string {
        const code = qrcode(0, "L");
        code.addData(setupURI);
        code.make();
        return code.createDataURL(4, 4);
    }

    function formatError(error: unknown): string {
        return error instanceof Error ? error.message : String(error);
    }

    async function prepareCheck(): Promise<void> {
        preparing = true;
        preparationError = "";
        try {
            const relay = resolveLocalP2PCheckRelayOverride(window.location);
            const generated = await generateP2PCheckSetup(target, { relay });
            qrDataURL = createQRCodeDataURL(generated.setupURI);
            setup = generated;
            currentTime = Date.now();
        } catch (error) {
            preparationError = formatError(error);
        } finally {
            preparing = false;
        }
    }

    function updateElapsedTime(): void {
        elapsedMilliseconds = Date.now() - monitorStartedAt;
    }

    async function startMonitor(): Promise<void> {
        if (!setup || monitorStarting || monitorActive) {
            return;
        }
        monitorStarting = true;
        monitorError = "";
        const newSession = new P2PCheckSession();
        session = newSession;
        try {
            await newSession.start(setup.browserSettings, setup.browserDeviceName, (nextStatus) => {
                status = nextStatus;
            });
            monitorActive = true;
            monitorStartedAt = Date.now();
            elapsedMilliseconds = 0;
            elapsedTimer = setInterval(updateElapsedTime, 250);
        } catch (error) {
            monitorError = formatError(error);
            monitorActive = false;
        } finally {
            monitorStarting = false;
        }
    }

    async function copyText(value: string, kind: "uri" | "passphrase"): Promise<void> {
        copyError = "";
        if (kind === "uri" && (!setup || !isTimeBoundSetupURIUsableNow(setup.setupURIUsableUntil))) {
            currentTime = Date.now();
            copyError = uiText("This Setup URI is outside its time window. Start a fresh check.", "このセットアップ URI は有効期間外です。新しいテストを開始してください。");
            return;
        }
        try {
            await navigator.clipboard.writeText(value);
            copied = kind;
            if (copyTimer !== undefined) {
                clearTimeout(copyTimer);
            }
            copyTimer = setTimeout(() => {
                copied = undefined;
            }, 2_000);
        } catch (error) {
            copyError = uiFormat("Copying failed: {0}. Select the text and copy it manually.", "コピーに失敗しました：{0}。テキストを選択して手動でコピーしてください。", formatError(error));
        }
    }

    async function startFreshCheck(): Promise<void> {
        freshCheckStarting = true;
        if (elapsedTimer !== undefined) {
            clearInterval(elapsedTimer);
        }
        await session?.stop();
        window.location.reload();
    }

    function scrollToSetupQRCode(): void {
        const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        setupCard?.scrollIntoView({
            behavior: reducedMotion ? "auto" : "smooth",
            block: "start",
        });
        setupHeading?.focus({ preventScroll: true });
    }

    async function showSetupQRCode(): Promise<void> {
        await tick();
        scrollToSetupQRCode();
    }

    async function startAdditionalDeviceAttempt(): Promise<void> {
        if (
            !setupURIUsable ||
            !monitorActive ||
            outcome !== "connected" ||
            activeConnections === 0 ||
            additionalDeviceAttempt
        ) {
            return;
        }
        additionalDeviceAttempt = {
            baseline: captureP2PAdditionalCheckBaseline(diagnostics),
            startedAtElapsedMilliseconds: elapsedMilliseconds,
        };
        await showSetupQRCode();
    }

    function formatSetupURIEnd(usableUntil: number): string {
        return new Intl.DateTimeFormat(undefined, {
            year: "numeric",
            month: "short",
            day: "numeric",
            weekday: "short",
            hour: "numeric",
            minute: "2-digit",
            second: "2-digit",
            timeZoneName: "short",
        }).format(new Date(usableUntil));
    }

    function openSetupURI(event: MouseEvent): void {
        if (!setup || !isTimeBoundSetupURIUsableNow(setup.setupURIUsableUntil)) {
            event.preventDefault();
            currentTime = Date.now();
        }
    }

    onMount(() => {
        const refresh = () => (currentTime = Date.now());
        const timer = setInterval(refresh, 1_000);
        window.addEventListener("focus", refresh);
        document.addEventListener("visibilitychange", refresh);
        return () => {
            clearInterval(timer);
            window.removeEventListener("focus", refresh);
            document.removeEventListener("visibilitychange", refresh);
        };
    });

    onDestroy(() => {
        if (elapsedTimer !== undefined) {
            clearInterval(elapsedTimer);
        }
        if (copyTimer !== undefined) {
            clearTimeout(copyTimer);
        }
        void session?.stop();
    });
</script>

<svelte:head>
    <meta name="theme-color" content="#12233f" />
</svelte:head>

<main class="check-shell">
    <header class="hero">
        <a class="eyebrow" href="./index.html">Self-hosted LiveSync · WebPeer</a>
        <h1>{uiText("P2P connection check", "P2P 接続テスト")}</h1>
        <p class="hero-copy">
            {uiText("See whether one LiveSync device can establish a WebRTC connection to this browser on the current network.", "現在のネットワークで、LiveSync を使用する端末からこのブラウザーに WebRTC で接続できるか確認します。")}
        </p>
        <div class="scope-note" role="note">
            <span aria-hidden="true">◇</span>
            <strong>{uiText("Empty test Vaults only.", "テスト用の空の Vault だけを使用してください。")}</strong>
            {uiText("This is a disposable connectivity check, not a synchronisation or backup test.", "このテストでは一時的な接続を確認します。同期やバックアップの動作は検証しません。")}
        </div>
    </header>

    <section class="step-card" aria-labelledby="choose-target-heading">
        <div class="step-number" aria-hidden="true">1</div>
        <div class="step-content">
            <p class="section-kicker">{uiText("Choose one target", "対象を 1 台選択")}</p>
            <h2 id="choose-target-heading">{uiText("Which device will connect to this browser?", "このブラウザーに接続する端末を選んでください")}</h2>
            <p class="section-copy">
                {uiText("Check desktop and mobile separately. A fresh test gives each device its own random room and clear diagnostic counters.", "デスクトップとモバイルは別々にテストしてください。テストを新しく始めると、端末ごとにランダムなルームが作成され、診断カウンターがリセットされます。")}
            </p>

            <fieldset class="target-picker" disabled={setup !== undefined}>
                <legend class="visually-hidden">{uiText("Target device", "対象端末")}</legend>
                <label class:chosen={target === "desktop"} class="target-option">
                    <input type="radio" bind:group={target} value="desktop" />
                    <span class="target-icon" aria-hidden="true">▰</span>
                    <span>
                        <strong>{uiText("Desktop LiveSync", "デスクトップ版 LiveSync")}</strong>
                        <small>{uiText("Browser ↔ desktop plug-in", "ブラウザー ↔ デスクトップ版プラグイン")}</small>
                    </span>
                </label>
                <label class:chosen={target === "mobile"} class="target-option">
                    <input type="radio" bind:group={target} value="mobile" />
                    <span class="target-icon mobile" aria-hidden="true">▯</span>
                    <span>
                        <strong>{uiText("Mobile LiveSync", "モバイル版 LiveSync")}</strong>
                        <small>{uiText("Browser ↔ mobile plug-in", "ブラウザー ↔ モバイル版プラグイン")}</small>
                    </span>
                </label>
            </fieldset>

            <button class="primary-action" type="button" onclick={prepareCheck} disabled={preparing || setup !== undefined}>
                {preparing ? uiText("Preparing locally…", "このブラウザーで準備中…") : uiFormat("Prepare {0} check", "{0}のテストを準備", targetLabel)}
            </button>
            <p class="privacy-line">
                {uiText("Preparing generates and encrypts everything in this browser. It does not contact the signalling relay.", "準備中のデータ生成と暗号化はすべてこのブラウザー内で行います。シグナリングリレーには接続しません。")}
            </p>
            {#if preparationError}
                <p class="inline-error" role="alert">{preparationError}</p>
            {/if}
        </div>
    </section>

    {#if setup}
        <section bind:this={setupCard} class="step-card setup-card" aria-labelledby="setup-heading">
            <div class="step-number" aria-hidden="true">2</div>
            <div class="step-content">
                <p class="section-kicker">{uiText("Set up the empty Vault", "空の Vault をセットアップ")}</p>
                <h2 bind:this={setupHeading} id="setup-heading" tabindex="-1">
                    {additionalDeviceAttempt
                        ? uiText("Use this same one-off configuration on another device", "別の端末でも同じテスト用設定を使用")
                        : uiFormat("Open this one-off configuration on {0}", "{0}でこのテスト用設定を開く", targetLabel)}
                </h2>
                {#if additionalDeviceAttempt}
                    <p class="section-copy">
                        {uiText("Keep the browser and first device open. In another new empty Vault, scan this same QR code or open the same Setup URI, then enter the same separate passphrase.", "ブラウザーと最初の端末を開いたままにします。別の新しい空の Vault で同じ QR コードをスキャンするか、同じセットアップ URI を開き、先ほどと同じパスフレーズを入力します。")}
                    </p>
                    <p class="reuse-note" role="note">
                        {uiText("The room, credentials, connection, and existing counters have not been reset. The additional-device result uses the values recorded when you selected the button.", "ルーム、認証情報、接続、カウンターはリセットされていません。追加端末の結果は、ボタンを押した時点の値を基準にしています。")}
                    </p>
                {:else}
                    <p class="section-copy">
                        {uiText("In a new empty Vault with Self-hosted LiveSync installed and enabled, scan the QR code or open the Setup URI. Enter the separate passphrase when prompted.", "新しい空の Vault で Self-hosted LiveSync をインストールして有効にし、QR コードをスキャンするか、セットアップ URI を開きます。求められたら別に表示されたパスフレーズを入力してください。")}
                    </p>
                {/if}

                <div class="setup-grid">
                    <div class="qr-panel">
                        {#if setupURIUsable}
                        <img
                            src={qrDataURL}
                            alt={additionalDeviceAttempt
                                ? uiText("Setup URI QR code for another device", "別の端末用のセットアップ URI の QR コード")
                                : uiFormat("Setup URI QR code for the {0} check", "{0}のテスト用セットアップ URI の QR コード", targetLabel)}
                        />
                        <p>
                            {additionalDeviceAttempt
                                ? uiText("This is the original encrypted Setup URI; it was not regenerated.", "最初に暗号化したセットアップ URI をそのまま使用しています。")
                                : uiText("QR contains the encrypted Setup URI only.", "QR コードには暗号化されたセットアップ URI だけが含まれます。")}
                        </p>
                        {:else}
                            <p role="alert">{uiText("This Setup URI is outside its time window. Start a fresh check to set up another device. A device that already imported it can still be monitored below.", "このセットアップ URI は有効期間外です。別の端末を設定するには新しいテストを開始してください。すでに取り込んだ端末は引き続き下で監視できます。")}</p>
                            <button type="button" onclick={startFreshCheck} disabled={freshCheckStarting}>
                                {freshCheckStarting ? uiText("Starting…", "開始中…") : uiText("Start a fresh check", "新しいテストを開始")}
                            </button>
                        {/if}
                    </div>

                    <div class="credential-panel">
                        <label for="setup-passphrase">{uiText("Setup URI passphrase", "セットアップ URI のパスフレーズ")}</label>
                        <div class="copy-row compact">
                            <input
                                id="setup-passphrase"
                                value={setup.setupPassphrase}
                                autocomplete="off"
                                spellcheck="false"
                                readonly
                            />
                            <button type="button" onclick={() => copyText(setup!.setupPassphrase, "passphrase")}>
                                {copied === "passphrase" ? uiText("Copied", "コピーしました") : translateMessage("Copy")}
                            </button>
                        </div>
                        <p class="field-help">{uiText("Type this when LiveSync asks to decrypt the Setup URI.", "LiveSync がセットアップ URI を復号する際に入力してください。")}</p>

                        <p class="field-help">
                            {#if setupURIUsable}
                                {uiFormat("Ephemeral Setup URI: usable until {0}", "一時セットアップ URI の有効期限：{0}", formatSetupURIEnd(setup.setupURIUsableUntil))}
                                {remainingMinutes < 1 ? uiText("(less than 1 minute remaining).", "（残り 1 分未満）") : uiFormat("({0} minutes remaining).", "（残り {0} 分）", remainingMinutes)}
                            {:else}
                                {uiText("This Setup URI is outside its time window. Generate a new one before sharing it.", "このセットアップ URI は有効期間外です。共有する前に新しく生成してください。")}
                            {/if}
                        </p>

                        {#if setupURIUsable}
                        <label for="setup-uri">{uiText("Setup URI", "セットアップ URI")}</label>
                        <textarea
                            id="setup-uri"
                            rows="4"
                            autocomplete="off"
                            spellcheck="false"
                            readonly
                            value={setup.setupURI}
                        ></textarea>
                        <div class="button-row">
                            <button type="button" onclick={() => copyText(setup!.setupURI, "uri")}>
                                {copied === "uri" ? uiText("Copied URI", "URI をコピーしました") : uiText("Copy Setup URI", "セットアップ URI をコピー")}
                            </button>
                            <a class="button-link" href={setup.setupURI} onclick={openSetupURI}>{uiText("Open in Obsidian", "Obsidian で開く")}</a>
                        </div>
                        {/if}
                        {#if copyError}
                            <p class="inline-error" role="alert">{copyError}</p>
                        {/if}
                    </div>
                </div>

                <dl class="session-details">
                    <div>
                        <dt>{uiText("Target", "対象")}</dt>
                        <dd>{targetLabel}</dd>
                    </div>
                    <div>
                        <dt>{uiText("Test Group ID", "テスト用グループ ID")}</dt>
                        <dd>{setup.groupId}</dd>
                    </div>
                    <div>
                        <dt>{uiText("Signalling relay", "シグナリングリレー")}</dt>
                        <dd>{setup.relay}</dd>
                    </div>
                </dl>
            </div>
        </section>

        <section class="step-card results-card" aria-labelledby="monitor-heading">
            <div class="step-number" aria-hidden="true">3</div>
            <div class="step-content">
                <p class="section-kicker">{uiText("Watch the browser diagnostics", "ブラウザーの診断情報を確認")}</p>
                <h2 id="monitor-heading">{uiFormat("Start monitoring, then complete setup on {0}", "監視を開始してから、{0}でセットアップを完了してください", targetLabel)}</h2>
                <p class="section-copy">
                    {uiFormat("Starting monitoring joins the configured signalling relay. Keep this page and the target Vault open for at least {0} seconds.", "監視を開始すると設定されたシグナリングリレーに接続します。このページと対象の Vault を少なくとも {0} 秒間開いたままにしてください。", observationSeconds)}
                </p>

                <button
                    class="primary-action monitor-action"
                    type="button"
                    onclick={startMonitor}
                    disabled={monitorStarting || monitorActive}
                >
                    {monitorStarting ? uiText("Starting browser peer…", "ブラウザー側のピアを起動中…") : monitorActive ? uiText("Monitoring is active", "監視中") : uiText("Start connection monitor", "接続の監視を開始")}
                </button>

                <div class="outcome" class:success={outcomeCopy.tone === "success"} class:warning={outcomeCopy.tone === "warning"} class:error={outcomeCopy.tone === "error"} class:progress={outcomeCopy.tone === "progress"} aria-live="polite">
                    <div class="outcome-mark" aria-hidden="true">
                        {outcome === "connected" ? "✓" : outcome === "error" ? "!" : outcome === "inconclusive" ? "?" : "•"}
                    </div>
                    <div>
                        <h3>{outcomeCopy.title}</h3>
                        <p>{outcomeCopy.body}</p>
                        {#if monitorActive}
                            <small>{uiFormat("{0}s observed · {1} currently connected", "監視時間 {0} 秒・現在 {1} 件接続中", elapsedSeconds, activeConnections)}</small>
                        {/if}
                        {#if monitorError}
                            <code>{monitorError}</code>
                        {/if}
                    </div>
                </div>

                <div class="metrics" aria-label={uiText("WebRTC diagnostic totals since this page opened", "このページを開いてからの WebRTC 診断の合計")}>
                    <article>
                        <span>{uiText("New", "新規")}</span>
                        <strong data-testid="diag-new">{diagnostics.totalNewConnections}</strong>
                        <small>{uiText("connection states", "接続状態")}</small>
                    </article>
                    <article class="successful">
                        <span>{uiText("Successful", "成功")}</span>
                        <strong data-testid="diag-successful">{diagnostics.totalSuccessfulConnections}</strong>
                        <small>{uiText("connection states", "接続状態")}</small>
                    </article>
                    <article class="failed">
                        <span>{uiText("Failed", "失敗")}</span>
                        <strong data-testid="diag-failed">{diagnostics.totalFailedConnections}</strong>
                        <small>{uiText("connection states", "接続状態")}</small>
                    </article>
                    <article>
                        <span>{uiText("Closed", "終了")}</span>
                        <strong data-testid="diag-closed">{diagnostics.totalClosedConnections}</strong>
                        <small>{uiText("connection states", "接続状態")}</small>
                    </article>
                </div>

                <p class="counter-note">
                    {uiText("These are negotiation events, not device counts.", "表示されるのは接続交渉のイベント数です。端末数とは異なります。")} <strong>{uiText("Successful > 0", "成功 > 0")}</strong>
                    {uiText("is the connection signal; later failures or closures do not erase it.", "なら接続に成功しています。その後に失敗や切断があっても成功の記録は残ります。")}
                </p>

                {#if additionalProgress && additionalOutcomeCopy}
                    <div
                        class="outcome additional-outcome"
                        class:success={additionalOutcomeCopy.tone === "success"}
                        class:warning={additionalOutcomeCopy.tone === "warning"}
                        class:progress={additionalOutcomeCopy.tone === "progress"}
                        aria-live="polite"
                        data-testid="additional-device-outcome"
                    >
                        <div class="outcome-mark" aria-hidden="true">
                            {additionalProgress.outcome === "connected"
                                ? "✓"
                                : additionalProgress.outcome === "inconclusive"
                                  ? "?"
                                  : "•"}
                        </div>
                        <div>
                            <p class="section-kicker">{uiText("Another device in this room", "このルームの別の端末")}</p>
                            <h3>{additionalOutcomeCopy.title}</h3>
                            <p>{additionalOutcomeCopy.body}</p>
                            <small>
                                {uiFormat("{0}s observed ·", "監視時間 {0} 秒・", additionalElapsedSeconds)}
                                <span data-testid="additional-successful">
                                    {uiFormat("+{0} successful", "成功 +{0} 件", additionalProgress.successfulConnections)}
                                </span>
                                ·
                                <span data-testid="additional-active-connections">
                                    {uiFormat("+{0} active", "接続中 +{0} 件", additionalProgress.activeConnections)}
                                </span>
                            </small>
                        </div>
                    </div>
                    <p class="counter-note additional-caveat">
                        {uiText("Same-room counters remain cumulative and connections are not device counts. The first device must stay connected; a fresh room remains the clearest per-device comparison.", "同じルームのカウンターは累積値であり、接続数と端末数は異なります。最初の端末は接続したままにしてください。端末ごとに比較するには、新しいルームを使うのが最も確実です。")}
                    </p>
                {/if}

                <div class="session-actions">
                    <button class="secondary-action" type="button" onclick={showSetupQRCode}>
                        {uiText("Show the Setup QR again", "セットアップ用 QR コードを再表示")}
                    </button>
                    {#if outcome === "connected" && !additionalDeviceAttempt}
                        <button
                            class="primary-action"
                            type="button"
                            onclick={startAdditionalDeviceAttempt}
                            disabled={!setupURIUsable || activeConnections === 0}
                        >
                            {!setupURIUsable
                                ? uiText("Setup URI window ended; start a fresh check", "セットアップ URI の有効期間が終了しました。新しいテストを開始してください")
                                : activeConnections === 0
                                ? uiText("Waiting for the first device to reconnect…", "最初の端末の再接続を待っています…")
                                : uiText("Try another device without resetting", "リセットせずに別の端末をテスト")}
                        </button>
                    {/if}
                    <button
                        class="secondary-action"
                        type="button"
                        onclick={startFreshCheck}
                        disabled={freshCheckStarting}
                    >
                        {freshCheckStarting ? uiText("Closing this check…", "テストを終了中…") : uiText("Start a fresh check for the other device", "別の端末で新しいテストを開始")}
                    </button>
                </div>
            </div>
        </section>

        <aside class="next-step" aria-labelledby="next-step-heading">
            <p class="section-kicker">{uiText("What this tells you", "結果の見方")}</p>
            <h2 id="next-step-heading">{uiText("Use the result as a P2P preflight", "P2P 利用前の確認に結果を活用する")}</h2>
            <div class="next-step-grid">
                <div>
                    <h3>{uiText("If both devices are observed", "両方の端末で接続を確認できた場合")}</h3>
                    <p>
                        {uiText("P2P looks plausible on these networks. Separate fresh checks give the clearest device comparison. For a stronger final check, use two disposable empty Vaults and verify a note round trip directly between your devices.", "これらのネットワークで P2P を利用できる見込みがあります。端末ごとに新しいテストを行うと比較しやすくなります。最終確認にはテスト用の空の Vault を 2 つ使い、端末間で直接ノートを双方向に同期できるか確認してください。")}
                    </p>
                </div>
                <div>
                    <h3>{uiText("If checks repeatedly do not connect", "何度テストしても接続できない場合")}</h3>
                    <p>
                        {uiText("Network policy or NAT may make P2P unreliable. Use CouchDB when you need a predictable synchronisation path across these networks.", "ネットワークの制限や NAT により P2P 接続が不安定になることがあります。安定した同期が必要な場合は CouchDB を使用してください。")}
                    </p>
                </div>
            </div>
        </aside>
    {/if}

    <footer>
        <p>
            {uiText("The generated credentials are disposable. Delete the empty test Vault afterwards and generate new credentials for any real setup.", "生成した認証情報はテスト専用です。テストが終わったら空のテスト用 Vault を削除し、実際のセットアップでは新しい認証情報を生成してください。")}
        </p>
    </footer>
</main>
