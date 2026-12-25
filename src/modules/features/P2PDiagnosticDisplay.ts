import { currentLang } from "@/common/translation";
import type {
    P2PDiagnostics,
    P2PDiagnosticCode,
    P2PDiagnosticEvent,
    P2PDiagnosticReason,
    P2PDiagnosticSnapshot,
} from "@vrtmrz/livesync-commonlib/p2p";

export const P2P_DIAGNOSTIC_LOG_KEY = "p2p-diagnostic";

const labels = {
    "room-opening": "Room opening",
    "room-opened": "Room opened",
    "room-closed": "Room closed",
    "room-open-failed": "Room could not open",
    "room-close-failed": "Room could not close",
    "room-open-cancelled": "Room opening cancelled",
    "room-join-error": "Peer could not join the room",
    "peer-advertised": "Peer advertised",
    "peer-left": "Peer left",
    "rtc-failed": "RTC connection failed",
    "auth-accepted": "Authentication accepted",
    "auth-refused": "Authentication refused",
    "auth-timeout": "Authentication timed out",
    "auth-cancelled": "Authentication cancelled",
    "auth-error": "Authentication failed",
    "pull-started": "Pull started",
    "pull-completed": "Pull completed",
    "pull-failed": "Pull failed",
    "pull-cancelled": "Pull cancelled",
    "watch-enabled": "Watching peer changes",
    "watch-disabled": "Stopped watching peer changes",
    "watch-skipped": "Automatic watch skipped",
    "broadcast-enabled": "Announcing changes",
    "broadcast-disabled": "Stopped announcing changes",
    "change-notification-received": "Change notification received",
    "change-notification-ignored": "Change notification ignored",
    "change-notification-sent": "Change notification sent",
    "change-notification-timeout": "Change notification timed out",
    "change-notification-cancelled": "Change notification cancelled",
    "change-notification-error": "Change notification failed",
} satisfies Record<P2PDiagnosticCode, string>;

const reasons: Partial<Record<P2PDiagnosticReason, string>> = {
    "relay-details-unobserved": "relay replies not observed",
    "transport-error": "transport error",
    "replication-error": "replication error",
    "replication-not-ready": "replication not ready",
    "already-running": "replication already running",
    "not-watching": "peer is not watched",
    "not-accepted": "peer is not accepted",
    "setup-in-progress": "setup in progress",
    "peer-not-broadcasting": "peer is not announcing changes",
    "peer-broadcast-unobserved": "peer announcement state not observed",
    "authentication-unobserved": "authentication response not observed",
    ICE_GATHERING_NOT_COMPLETED: "ICE gathering did not complete",
    ICE_CONNECTIVITY_FAILED: "ICE connectivity failed",
    STUN_REQUEST_TIMEOUT: "STUN request timed out",
    SIGNALING_NOT_STABLE: "signalling did not stabilise",
    CONNECTION_DROPPED_AFTER_ESTABLISHED: "established connection dropped",
    NETWORK_INTERRUPTED: "network interrupted",
    UNKNOWN: "reason not observed",
};

const japaneseLabels = {
    "room-opening": "ルームを開いています",
    "room-opened": "ルームを開きました",
    "room-closed": "ルームを閉じました",
    "room-open-failed": "ルームを開けませんでした",
    "room-close-failed": "ルームを閉じられませんでした",
    "room-open-cancelled": "ルームを開く操作をキャンセルしました",
    "room-join-error": "ピアがルームに参加できませんでした",
    "peer-advertised": "ピアの通知を受け取りました",
    "peer-left": "ピアが退出しました",
    "rtc-failed": "RTC 接続に失敗しました",
    "auth-accepted": "認証を許可しました",
    "auth-refused": "認証を拒否しました",
    "auth-timeout": "認証がタイムアウトしました",
    "auth-cancelled": "認証をキャンセルしました",
    "auth-error": "認証に失敗しました",
    "pull-started": "受信を開始しました",
    "pull-completed": "受信が完了しました",
    "pull-failed": "受信に失敗しました",
    "pull-cancelled": "受信をキャンセルしました",
    "watch-enabled": "ピアの変更を監視中です",
    "watch-disabled": "ピアの変更監視を停止しました",
    "watch-skipped": "自動監視をスキップしました",
    "broadcast-enabled": "変更を通知中です",
    "broadcast-disabled": "変更の通知を停止しました",
    "change-notification-received": "変更通知を受信しました",
    "change-notification-ignored": "変更通知を無視しました",
    "change-notification-sent": "変更通知を送信しました",
    "change-notification-timeout": "変更通知がタイムアウトしました",
    "change-notification-cancelled": "変更通知をキャンセルしました",
    "change-notification-error": "変更通知に失敗しました",
} satisfies Record<P2PDiagnosticCode, string>;

const japaneseReasons: Partial<Record<P2PDiagnosticReason, string>> = {
    "relay-details-unobserved": "リレーからの応答を未確認",
    "transport-error": "通信エラー",
    "replication-error": "同期エラー",
    "replication-not-ready": "同期の準備が未完了",
    "already-running": "同期が実行中",
    "not-watching": "ピアを監視していません",
    "not-accepted": "ピアを許可していません",
    "setup-in-progress": "セットアップ中",
    "peer-not-broadcasting": "ピアからの変更通知が無効",
    "peer-broadcast-unobserved": "ピアの変更通知の状態を未確認",
    "authentication-unobserved": "認証応答を未確認",
    ICE_GATHERING_NOT_COMPLETED: "ICE 候補の収集が未完了",
    ICE_CONNECTIVITY_FAILED: "ICE 接続の失敗",
    STUN_REQUEST_TIMEOUT: "STUN リクエストのタイムアウト",
    SIGNALING_NOT_STABLE: "シグナリングが不安定",
    CONNECTION_DROPPED_AFTER_ESTABLISHED: "確立済みの接続が切断されました",
    NETWORK_INTERRUPTED: "ネットワークの中断",
    UNKNOWN: "原因を未確認",
};

const categories = ["relay", "peer", "sync"] as const;
const categoryLabels = { relay: "Relay", peer: "Peer", sync: "Sync" } as const;

function describeEvent(event: P2PDiagnosticEvent, japanese = false): string {
    const label = japanese ? japaneseLabels[event.code] ?? "不明な診断イベント" : labels[event.code] ?? "Unknown diagnostic event";
    const reason = event.reason ? (japanese ? japaneseReasons : reasons)[event.reason] : undefined;
    const peer = event.peerId ? ` [${event.peerId.replace(/[^A-Za-z0-9_-]/g, "?").slice(0, 12)}]` : "";
    return label + (reason ? `; ${reason}` : "") + peer;
}

function eventDate(event: P2PDiagnosticEvent): Date | undefined {
    const date = new Date(event.timestamp);
    return Number.isFinite(date.getTime()) ? date : undefined;
}

export function formatP2PDiagnosticLog(event: P2PDiagnosticEvent): string {
    const time = eventDate(event)?.toISOString() ?? "unknown time";
    return `[P2P Diag] ${categoryLabels[event.category]}: ${describeEvent(event)} (observed ${time})`;
}

export type P2PDiagnosticRow = {
    category: (typeof categories)[number];
    label: string;
    text: string;
    time: string;
    title: string;
};

export function projectP2PDiagnosticRows(snapshot: P2PDiagnosticSnapshot, available = true): P2PDiagnosticRow[] {
    const japanese = currentLang === "ja";
    const names = japanese ? { relay: "リレー", peer: "ピア", sync: "同期" } : categoryLabels;
    return categories.map((category) => {
        const event = snapshot[category];
        const date = event ? eventDate(event) : undefined;
        return {
            category,
            label: names[category],
            text: event
                ? describeEvent(event, japanese)
                : available
                  ? japanese ? "未確認" : "Not observed"
                  : japanese ? "利用不可" : "Unavailable",
            time: date?.toLocaleTimeString() ?? "",
            title: date?.toLocaleString() ?? "",
        };
    });
}

/** Replays the latest three observations, then follows the same accepted events written to the log. */
export function observeP2PDiagnosticRows(
    diagnostics: P2PDiagnostics,
    listener: (rows: readonly P2PDiagnosticRow[]) => void
): () => void {
    const available = !!(diagnostics.getDiagnosticSnapshot || diagnostics.onDiagnosticEvent);
    let snapshot = diagnostics.getDiagnosticSnapshot?.() ?? {};
    let disposed = false;
    const unsubscribe = diagnostics.onDiagnosticEvent?.((event) => {
        if (disposed) return;
        snapshot = { ...snapshot, [event.category]: event };
        listener(projectP2PDiagnosticRows(snapshot, available));
    });
    listener(projectP2PDiagnosticRows(snapshot, available));
    return () => {
        if (disposed) return;
        disposed = true;
        unsubscribe?.();
    };
}
