<script lang="ts">
    import { onDestroy, onMount } from "svelte";
    import type { GuestDialogProps } from "@/modules/services/LiveSyncUI/svelteDialog";
    import DialogHeader from "@/modules/services/LiveSyncUI/components/DialogHeader.svelte";
    import InfoNote from "@/modules/services/LiveSyncUI/components/InfoNote.svelte";
    import { $msg as translate } from "@/common/translation";
    import { uiText } from "@/common/uiText";
    import type {
        JoinedDeviceRow,
        JoinedDevicesDialogOptions,
        JoinedDevicesView,
    } from "@/serviceFeatures/joinedDevicesDialogTypes";

    const { setResult, getInitialData }: GuestDialogProps<"close", JoinedDevicesDialogOptions> = $props();
    let options = $state<JoinedDevicesDialogOptions>();
    let view = $state<JoinedDevicesView>();
    let isRefreshing = $state(false);
    let confirmingId = $state<string>();
    let forgettingId = $state<string>();
    let statusMessage = $state("");
    let errorMessage = $state("");
    let disposed = false;
    const busy = $derived(isRefreshing || forgettingId !== undefined);
    const title = uiText("Joined devices", "参加端末");

    onMount(() => {
        options = getInitialData?.();
        if (!options) {
            errorMessage = uiText("The device information could not be loaded. Close this dialogue and open Joined devices again if the remote configuration has changed.", "端末情報を読み込めませんでした。リモート設定を変更した場合は、この画面を閉じて「参加端末」を開き直してください。");
            return;
        }
        void refreshView();
    });

    onDestroy(() => {
        disposed = true;
        options?.cancel();
    });

    async function refreshView(afterForget = false) {
        const dialogOptions = options;
        if (!dialogOptions || disposed || isRefreshing || (forgettingId !== undefined && !afterForget)) return;

        isRefreshing = true;
        errorMessage = "";
        if (!afterForget) {
            statusMessage = "";
            confirmingId = undefined;
        }
        try {
            const refreshedView = await dialogOptions.refresh();
            if (disposed) return;
            view = refreshedView;
        } catch {
            if (!disposed) {
                errorMessage = uiText("The device information could not be loaded. Close this dialogue and open Joined devices again if the remote configuration has changed.", "端末情報を読み込めませんでした。リモート設定を変更した場合は、この画面を閉じて「参加端末」を開き直してください。");
            }
        } finally {
            if (!disposed) isRefreshing = false;
        }
    }

    function toggleConfirmation(device: JoinedDeviceRow) {
        if (busy || device.self) return;
        confirmingId = confirmingId === device.id ? undefined : device.id;
        errorMessage = "";
        statusMessage = "";
    }

    async function forgetDevice(device: JoinedDeviceRow) {
        const dialogOptions = options;
        if (!dialogOptions || disposed || busy || device.self || confirmingId !== device.id) return;

        forgettingId = device.id;
        confirmingId = undefined;
        errorMessage = "";
        statusMessage = "";
        try {
            const result = await dialogOptions.forget(device.id);
            if (disposed) return;

            if (result === "forgotten") {
                statusMessage = uiText("The device record was forgotten.", "端末の記録を削除しました。");
                await refreshView(true);
            } else if (result === "not-found") {
                statusMessage = uiText("The device record was already absent.", "端末の記録はすでに削除されていました。");
                await refreshView(true);
            } else if (result === "conflict") {
                errorMessage = uiText("The device list changed while you were trying to forget this device. Refresh the list before trying again.", "削除しようとしている間に端末一覧が変更されました。一覧を更新してから再試行してください。");
            } else {
                errorMessage = uiText("This remote does not support conditional updates, so the device record could not be removed.", "リモートが条件付き更新に対応していないため、端末の記録を削除できませんでした。");
            }
        } catch {
            if (!disposed) {
                errorMessage = uiText("Joined devices could not be updated. Refresh the list and try again. If the remote configuration has changed, close this dialogue and open Joined devices again.", "参加端末を更新できませんでした。一覧を更新して再試行してください。リモート設定を変更した場合は、この画面を閉じて「参加端末」を開き直してください。");
            }
        } finally {
            if (!disposed) forgettingId = undefined;
        }
    }

    function formatLastConnected(timestamp: number | undefined) {
        if (timestamp === undefined || !Number.isFinite(timestamp) || timestamp <= 0) return uiText("Not recorded", "記録なし");
        const date = new Date(timestamp);
        if (Number.isNaN(date.getTime())) return uiText("Not recorded", "記録なし");
        return date.toLocaleString();
    }
</script>

<DialogHeader {title} />
<div class="joined-devices-dialog">
    <p>
        {uiText("This list shows device information recorded by the remote. It does not show whether a device is online now.", "リモートに記録された端末情報です。現在オンラインかどうかは分かりません。")}
    </p>

    <InfoNote
        message="Synchronisation between different plug-in versions is generally safe unless the connection is explicitly blocked. However, it may be less efficient or use more storage, and P2P synchronisation may be unavailable."
    />

    {#if view}
        {#if !view.milestonePresent}
            <p class="state-message">{uiText("This remote does not currently have a record of joined devices.", "現在、このリモートに参加端末の記録はありません。")}</p>
        {/if}
        {#if view.cleaned}
            <p class="state-message">
                {uiText("This remote has been cleaned. Use the existing recovery process to join devices again as needed.", "リモートはクリーンアップ済みです。必要に応じて通常の復旧手順で端末を再び参加させてください。")}
            </p>
        {/if}
        {#if view.locked}
            <p class="state-message">
                {uiText("This remote is locked. Use the existing recovery process for devices that need to join again.", "リモートはロックされています。端末を再び参加させるには、通常の復旧手順に従ってください。")}
            </p>
        {/if}
    {/if}

    {#if errorMessage}
        <p class="error-message" role="alert">{errorMessage}</p>
    {/if}
    {#if statusMessage}
        <p class="status-message" role="status">{statusMessage}</p>
    {/if}
    {#if isRefreshing && !view}
        <p role="status">{uiText("Loading joined devices…", "参加端末を読み込んでいます…")}</p>
    {/if}

    {#if view}
        {#if view.devices.length > 0}
            <ul class="device-list">
                {#each view.devices as device (device.id)}
                    <li class="device-card">
                        <div class="device-heading">
                            <div class="device-identity">
                                {#if device.self}
                                    <span class="device-badge">{translate("This device")}</span>
                                {/if}
                                <code class="device-id">{device.id}</code>
                            </div>
                            <div class="device-badges">
                                <span class="device-badge">
                                    {device.accepted ? uiText("Accepted", "承認済み") : uiText("Not accepted", "未承認")}
                                </span>
                                {#if device.lockedOut}
                                    <span class="device-badge device-badge-warning">{uiText("Locked out", "ロックアウト中")}</span>
                                {/if}
                            </div>
                        </div>

                        {#if device.self && device.lockedOut}
                            <p class="state-message">
                                {uiText("This device has been locked out. Use the existing recovery process to join again.", "この端末はロックアウトされています。再び参加するには、通常の復旧手順に従ってください。")}
                            </p>
                        {/if}

                        <dl class="device-details">
                            <div>
                                <dt>{uiText("Platform", "プラットフォーム")}</dt>
                                <dd>{device.platform || uiText("Unknown platform", "プラットフォーム不明")}</dd>
                            </div>
                            <div>
                                <dt>{translate("Plug-in version")}</dt>
                                <dd>{device.pluginVersion || uiText("Not recorded", "記録なし")}</dd>
                            </div>
                            <div>
                                <dt>{uiText("App version", "アプリのバージョン")}</dt>
                                <dd>{device.appVersion || uiText("Not recorded", "記録なし")}</dd>
                            </div>
                            <div>
                                <dt>{uiText("Last recorded", "最終接続記録")}</dt>
                                <dd>{formatLastConnected(device.lastConnected)}</dd>
                            </div>
                        </dl>

                        {#if !device.self}
                            {#if confirmingId === device.id}
                                <div class="forget-confirmation">
                                    <p><strong>{uiText("Forget this device record?", "この端末の記録を削除しますか？")}</strong></p>
                                    <p>
                                        {uiText("This removes only this device's record from the remote.", "リモートからこの端末の記録だけを削除します。")}
                                    </p>
                                    <p>
                                        {uiText("Forgetting the record does not delete Vault files or revoke credentials.", "記録を削除しても Vault のファイルは削除されず、認証情報も失効しません。")}
                                    </p>
                                    <p>
                                        {view.locked
                                            ? uiText("This remote is locked. If the device returns, use the existing recovery process to join it again.", "リモートはロックされています。この端末を再び参加させる場合は、通常の復旧手順に従ってください。")
                                            : uiText("This remote is unlocked. A device that returns can register again.", "リモートはロックされていません。端末が再接続すると再登録できます。")}
                                    </p>
                                    <div class="device-actions">
                                        <button disabled={busy} onclick={() => toggleConfirmation(device)}>
                                            {translate("Cancel")}
                                        </button>
                                        <button
                                            class="mod-warning"
                                            disabled={busy}
                                            onclick={() => void forgetDevice(device)}
                                        >
                                            {uiText("Forget device", "端末の記録を削除")}
                                        </button>
                                    </div>
                                </div>
                            {:else}
                                <div class="device-actions">
                                    <button disabled={busy} onclick={() => toggleConfirmation(device)}>
                                        {forgettingId === device.id
                                            ? uiText("Forgetting…", "削除しています…")
                                            : uiText("Forget device", "端末の記録を削除")}
                                    </button>
                                </div>
                            {/if}
                        {/if}
                    </li>
                {/each}
            </ul>
        {:else if !isRefreshing}
            <p>{uiText("No joined devices are recorded on this remote.", "このリモートには参加端末が記録されていません。")}</p>
        {/if}
    {/if}

    <div class="dialog-controls">
        <button disabled={busy} onclick={() => void refreshView()}>{translate("Refresh")}</button>
        <button onclick={() => setResult("close")}>{translate("Close")}</button>
    </div>
</div>

<style>
    .joined-devices-dialog {
        display: flex;
        flex-direction: column;
        gap: var(--size-4-2);
        min-width: 0;
        max-width: 100%;
    }

    p {
        margin: 0;
        overflow-wrap: anywhere;
    }

    .state-message,
    .forget-confirmation {
        border-left: 3px solid var(--interactive-accent);
        padding: var(--size-4-2);
        background: var(--background-secondary);
    }

    .error-message {
        color: var(--text-error);
    }

    .device-list {
        display: grid;
        gap: var(--size-4-2);
        list-style: none;
        margin: 0;
        min-width: 0;
        padding: 0;
    }

    .device-card {
        display: flex;
        flex-direction: column;
        gap: var(--size-4-2);
        min-width: 0;
        overflow-wrap: anywhere;
        border: 1px solid var(--background-modifier-border);
        border-radius: var(--radius-m);
        padding: var(--size-4-3);
    }

    .device-heading {
        display: flex;
        flex-wrap: wrap;
        align-items: flex-start;
        justify-content: space-between;
        gap: var(--size-4-2);
        min-width: 0;
    }

    .device-identity,
    .device-badges {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--size-4-2);
        min-width: 0;
    }

    .device-id {
        display: block;
        min-width: 0;
        max-width: 100%;
        overflow-wrap: anywhere;
        white-space: normal;
    }

    .device-badge {
        border-radius: var(--radius-s);
        background: var(--background-secondary);
        padding: 0 var(--size-4-2);
        font-size: var(--font-ui-smaller);
    }

    .device-badge-warning {
        color: var(--text-warning);
    }

    .device-details {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(min(100%, 13rem), 1fr));
        gap: var(--size-4-2) var(--size-4-4);
        margin: 0;
        min-width: 0;
    }

    .device-details > div {
        min-width: 0;
    }

    dt {
        color: var(--text-muted);
        font-size: var(--font-ui-smaller);
    }

    dd {
        margin: 0;
        overflow-wrap: anywhere;
    }

    .forget-confirmation {
        display: flex;
        flex-direction: column;
        gap: var(--size-4-2);
        min-width: 0;
    }

    .device-actions,
    .dialog-controls {
        display: flex;
        flex-wrap: wrap;
        justify-content: flex-end;
        gap: var(--size-4-2);
    }

    button {
        min-height: 44px;
    }

    @media (max-width: 480px) {
        .device-card {
            padding: var(--size-4-2);
        }

        .device-details {
            grid-template-columns: minmax(0, 1fr);
        }
    }
</style>
