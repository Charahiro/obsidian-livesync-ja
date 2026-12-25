import { uiText } from "@/common/uiText";
import type { NecessaryServices } from "@vrtmrz/livesync-commonlib/compat/interfaces/ServiceModule";
import type { DocumentID, LoadedEntry } from "@vrtmrz/livesync-commonlib/compat/common/types";
import { $msg } from "@/common/translation";
import type { ObsidianNoticeGroups } from "@/modules/services/ObsidianNoticeGroups";
import type { PendingReflection, ReflectionRecoveryView } from "@/serviceModules/replication/ReplicateResultProcessor";
import { OPEN_REFLECTION_RECOVERY_REVIEW } from "./reflectionRecoveryCommand";

type ReflectionRecoveryReviewHost = NecessaryServices<"API" | "UI" | "database" | "path" | "appLifecycle", never>;

const noticeGroup = "reflection-recovery-review";
const noticeItem = "pending-targets";

type ReviewTarget = {
    pending: PendingReflection;
    path: string;
    reason: string;
    label: string;
};

function targetKey(target: PendingReflection): string {
    return JSON.stringify([target.documentId, target.revision]);
}

function stateLabel(target: PendingReflection): string {
    const state = target.state === "waiting" ? uiText("Waiting", "待機中") : uiText("Needs review", "要確認");
    return target.running ? `${state} — ${uiText("Retry running", "再試行中")}` : state;
}

function readableReason(target: PendingReflection): string {
    const resourceDescriptions: Record<PendingReflection["resources"][number], string> = {
        "local-database": uiText("A local database operation failed while the file was being reflected.", "ファイルの反映中にローカルデータベースの操作が失敗しました。"),
        remote: uiText("Required file content could not be retrieved from the remote while the file was being reflected.", "ファイルの反映中にリモートから必要な内容を取得できませんでした。"),
    };
    const incompleteResources = [...new Set(target.resources)];
    if (incompleteResources.length > 0) {
        return incompleteResources.map((resource) => resourceDescriptions[resource]).join(" ");
    }

    const descriptions: Record<string, string> = {
        "local-database": uiText("The local database connection was unavailable when the file was being reflected.", "ファイルの反映中にローカルデータベースへ接続できませんでした。"),
        offline: uiText("The network was offline when the file content was needed.", "ファイルの内容を取得するときにネットワークがオフラインでした。"),
        transport: uiText("A network error prevented the file content from being retrieved.", "ネットワークエラーのためファイルの内容を取得できませんでした。"),
        missing: uiText("Required file content was not found on the server.", "必要なファイルの内容がサーバーにありませんでした。"),
        invalid: uiText("The retrieved file content could not be validated.", "取得したファイルの内容を検証できませんでした。"),
        cancelled: uiText("The content request was cancelled.", "内容の取得要求がキャンセルされました。"),
        unavailable: uiText("The file content could not be retrieved.", "ファイルの内容を取得できませんでした。"),
        authentication: uiText("The server did not authorise the content request.", "サーバーが内容の取得を許可しませんでした。"),
        configuration: uiText("Connection settings or compatibility checks prevented the content request.", "接続設定または互換性の確認により内容を要求できませんでした。"),
        interrupted: uiText("The previous retry was interrupted. Review the file before retrying.", "前回の再試行が中断されました。再試行の前にファイルを確認してください。"),
        "snapshot-save-failed": uiText("The pending recovery state could not be saved. The automatic retry was not started.", "保留中の復旧状態を保存できなかったため、自動再試行を開始しませんでした。"),
        "reflection-failed": uiText("Reflection could not be confirmed after the retry.", "再試行後に反映を確認できませんでした。"),
    };
    if (descriptions[target.reason]) {
        return descriptions[target.reason];
    }
    const reason = target.reason.trim();
    if (reason.length === 0) {
        return uiText("Reason unavailable", "原因不明");
    }
    return reason.length > 180 ? `${reason.slice(0, 177)}…` : reason;
}

async function resolveTarget(
    services: ReflectionRecoveryReviewHost["services"],
    pending: PendingReflection,
    index: number
): Promise<ReviewTarget> {
    let path = pending.documentId;
    try {
        const metadata = await services.database.localDatabase.getRaw<LoadedEntry>(pending.documentId as DocumentID);
        if (typeof metadata.path === "string") {
            const resolvedPath = services.path.getPath(metadata);
            if (resolvedPath) {
                path = resolvedPath;
            }
        }
    } catch {
        // Retain the unresolved record and expose its local document ID as the fallback target.
    }
    const reason = readableReason(pending);
    return {
        pending,
        path,
        reason,
        label: `${index + 1}. ${path} — ${stateLabel(pending)} — ${reason}`,
    };
}

/** Own the reflection-recovery dialogue, command, and grouped Notice for one host. */
export function useReflectionRecoveryReview(
    host: ReflectionRecoveryReviewHost,
    recovery: ReflectionRecoveryView,
    notices: ObsidianNoticeGroups
): void {
    const { services } = host;
    let disposed = false;
    let active = false;
    let startupCheckComplete = false;
    let stopRecoveryChanges: (() => void) | undefined;
    const notified = new Set<string>();

    const refreshNotice = () => {
        if (disposed || !startupCheckComplete) {
            return;
        }
        const needsReview = recovery.list().filter(({ state, running }) => state === "review" && !running);
        if (needsReview.length === 0) {
            notices.removeItem(noticeGroup, noticeItem);
            notices.hide(noticeGroup);
            return;
        }

        const newTargets = needsReview.filter((target) => !notified.has(targetKey(target)));
        if (newTargets.length === 0) {
            return;
        }
        for (const target of newTargets) {
            notified.add(targetKey(target));
        }
        notices.setItem(noticeGroup, noticeItem, {
            message: uiText("Some files could not be reflected in the Vault. Review the affected files.", "Vault に反映できなかったファイルがあります。該当するファイルを確認してください。"),
            action: {
                label: uiText("Review files", "ファイルを確認"),
                onSelect: () => {
                    if (!disposed) {
                        void services.UI.commands.invoke(OPEN_REFLECTION_RECOVERY_REVIEW, undefined);
                    }
                },
            },
        });
        notices.finish(noticeGroup, { durationMs: 15000 });
    };

    const showNoTargets = async (): Promise<void> => {
        const close = $msg("Close");
        await services.UI.confirm.askSelectStringDialogue(
            uiText("There are no files waiting for reflection review.", "反映状況の確認が必要なファイルはありません。"),
            [close],
            { title: uiText("Review files", "ファイルを確認"), defaultAction: close }
        );
    };

    const openReview = async (): Promise<void> => {
        const close = $msg("Close");
        const back = uiText("Back to file list", "ファイル一覧に戻る");
        const retry = uiText("Retry this file", "このファイルを再試行");

        while (!disposed) {
            const pending = recovery.list();
            if (pending.length === 0) {
                await showNoTargets();
                return;
            }

            const targets = await Promise.all(pending.map((target, index) => resolveTarget(services, target, index)));
            if (disposed) {
                return;
            }
            const selectedLabel = await services.UI.confirm.askSelectString(
                uiText("Choose a file to review. Each entry shows its state and reason.", "確認するファイルを選択してください。各項目に状態と理由が表示されます。"),
                targets.map(({ label }) => label)
            );
            if (disposed || selectedLabel === "") {
                return;
            }
            const selected = targets.find(({ label }) => label === selectedLabel);
            if (!selected) {
                continue;
            }

            const current = recovery
                .list()
                .find(
                    (candidate) =>
                        candidate.documentId === selected.pending.documentId &&
                        candidate.revision === selected.pending.revision
                );
            if (!current || current.running) {
                continue;
            }

            const detail = `${selected.path}\n${stateLabel(current)}\n${readableReason(current)}`;
            const choice = await services.UI.confirm.askSelectStringDialogue(detail, [retry, back, close], {
                title: uiText("Review file", "ファイルを確認"),
                defaultAction: back,
            });
            if (disposed || choice === false || choice === close) {
                return;
            }
            if (choice === back) {
                continue;
            }
            if (choice !== retry) {
                return;
            }

            const latest = recovery
                .list()
                .find(
                    (candidate) =>
                        candidate.documentId === current.documentId && candidate.revision === current.revision
                );
            if (!latest || latest.running) {
                continue;
            }
            try {
                await recovery.retry([latest.documentId]);
            } catch {
                if (disposed) {
                    return;
                }
                await services.UI.confirm.askSelectStringDialogue(
                    uiText("The retry could not be started. Try again later.", "再試行を開始できませんでした。しばらくしてからもう一度お試しください。"),
                    [close],
                    { title: uiText("Review file", "ファイルを確認"), defaultAction: close }
                );
                if (disposed) {
                    return;
                }
            }
        }
    };

    const unregisterCommand = services.UI.commands.register(OPEN_REFLECTION_RECOVERY_REVIEW, async () => {
        if (disposed) {
            return "unavailable";
        }
        if (active) {
            return "already-open";
        }
        active = true;
        try {
            await recovery.reconcile();
            await openReview();
        } catch {
            // Host dialogue shutdown can reject an active request during unload.
        } finally {
            active = false;
        }
        return disposed ? "unavailable" : "closed";
    });

    const stopStartupCheck = services.appLifecycle.onScanningStartupIssues.addHandler(async () => {
        await recovery.reconcile();
        if (disposed) {
            return true;
        }
        startupCheckComplete = true;
        stopRecoveryChanges ??= recovery.onChanged(refreshNotice);
        refreshNotice();
        return true;
    });

    services.appLifecycle.onUnload.addHandler(() => {
        disposed = true;
        stopRecoveryChanges?.();
        stopRecoveryChanges = undefined;
        stopStartupCheck();
        unregisterCommand();
        notices.removeItem(noticeGroup, noticeItem);
        notices.hide(noticeGroup);
        notified.clear();
        return Promise.resolve(true);
    });
}
