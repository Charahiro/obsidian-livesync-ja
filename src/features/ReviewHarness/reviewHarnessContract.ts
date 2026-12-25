import { uiText } from "@/common/uiText";
import type { ObsidianLiveSyncSettings, SettingsMigrationState } from "@vrtmrz/livesync-commonlib/settings";
import type { CompatibilityPause } from "@/serviceFeatures/compatibilityReview.evaluation.ts";
import type { ReviewHarnessScenarioResult, ReviewHarnessScenarioStatus } from "./reviewHarnessTypes";

export type { ReviewHarnessScenarioResult, ReviewHarnessScenarioStatus } from "./reviewHarnessTypes";

export const REVIEW_HARNESS_SCENARIOS = [
    {
        id: "settings-lifecycle",
        title: `設定のライフサイクル`,
        description: `読み込んだ設定に7つの同期項目があり、新規Vault向け推奨設定が実際の新規Vaultだけに適用されることを確認します。`,
        mode: "automatic",
        access: "read-only",
    },
    {
        id: "compatibility-review",
        title: `互換性レビューの境界`,
        description: `このデバイスの互換性確認による一時停止を検査し、明示的なレビューと再起動の境界を順に確認します。`,
        mode: "guided",
        access: "device-local-state",
    },
    {
        id: "vault-round-trip",
        title: `Vaultテスト用ファイルの往復確認`,
        description: `明示的な確認後、管理対象の固定テスト用ツリーを作成、読み取り、変更、名前変更、削除します。`,
        mode: "automatic",
        access: "dedicated-vault-fixtures",
    },
    {
        id: "id-generation-performance",
        title: uiText("ID generation performance", "ID生成の性能"),
        description: uiText(
            "Measures legacy and independent IDs with fixed in-memory inputs. Reports time per 1,000 IDs and per ID, key derivation time, and JavaScript heap samples where available. Keep Obsidian in the foreground.",
            "メモリ内の固定入力で従来方式と独立方式のIDを測定します。1,000個および1個あたりの生成時間、キー生成時間、取得可能な場合はJavaScriptヒープの測定値を報告します。Obsidianを前面に表示してください。"
        ),
        mode: "automatic",
        access: "read-only",
    },
    {
        id: "file-content-hash-performance",
        title: uiText("File content hash performance", "ファイル内容のハッシュ計算速度"),
        description: uiText(
            "Compares SHA-256 and xxHash64 on fixed in-memory Blob inputs of 4 KiB, 64 KiB, 1 MiB, and 50 MiB. Input construction is excluded from hash timings; engine initialisation and warm-up are reported separately. Keep Obsidian in the foreground.",
            "メモリ上の 4 KiB、64 KiB、1 MiB、50 MiB の固定データ（Blob）で SHA-256 と xxHash64 を比較します。入力データの作成時間は計測に含めず、エンジンの初期化とウォームアップの時間は別に表示します。Obsidian を前面に表示したままにしてください。"
        ),
        mode: "manual",
        access: "read-only",
    },
    {
        id: "database-connection-loss",
        title: "データベース接続切断の診断",
        description:
            "専用のテスト用データベースで接続を閉じ、ハンドルを確認し、再接続する手順を案内します。",
        mode: "guided",
        access: "dedicated-database-fixtures",
    },
    {
        id: "database-background-events",
        title: "データベースのバックグラウンドイベントの診断",
        description:
            "アプリがバックグラウンドに移り、再び前面に戻る際のデータベースイベントを専用のテスト環境で観測します。",
        mode: "guided",
        access: "dedicated-database-fixtures",
    },
    {
        id: "database-transaction-abort",
        title: "データベースのトランザクション中断の診断",
        description:
            "標準アダプターを使った一時データベースで中断イベントと読み取りの終了を観測します。Obsidian を前面に保ち、レポートをコピーしてから「Obsidian を再起動」を押してください。アプリ全体の復旧の可否は判定しません。",
        mode: "manual",
        access: "dedicated-database-fixtures",
    },
] as const;

export const REVIEW_HARNESS_SCENARIO_IDS = REVIEW_HARNESS_SCENARIOS.map(({ id }) => id);

export type ReviewHarnessScenario = (typeof REVIEW_HARNESS_SCENARIOS)[number];
export type ReviewHarnessScenarioId = ReviewHarnessScenario["id"];
export type ReviewHarnessScenarioMode = ReviewHarnessScenario["mode"];
export type ReviewHarnessScenarioAccess = ReviewHarnessScenario["access"];

export const REVIEW_HARNESS_AUTOMATIC_SCENARIO_IDS = [
    "settings-lifecycle",
] as const satisfies readonly ReviewHarnessScenarioId[];
export const REVIEW_HARNESS_FULL_REVIEW_SCENARIO_IDS = REVIEW_HARNESS_SCENARIOS.filter(
    ({ id }) =>
        id !== "database-connection-loss" && id !== "database-background-events" && id !== "database-transaction-abort"
).map(({ id }) => id);

export const REVIEW_HARNESS_STATE_KEY = "review-harness-v1";

export interface PendingReviewRun {
    readonly formatVersion: 1;
    readonly requestId: string;
    readonly scenarioId: "compatibility-review";
    readonly stage: "awaiting-restart";
    readonly requestedAt: string;
}

export type ParsedPendingReviewRun = { pendingRun?: PendingReviewRun; error?: string };

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null;
}

export function parsePendingReviewRun(serialised: string | null | undefined): ParsedPendingReviewRun {
    if (!serialised) return {};
    let value: unknown;
    try {
        value = JSON.parse(serialised) as unknown;
    } catch {
        return { error: `レビューハーネスの継続情報が有効なJSONではありません` };
    }
    if (!isRecord(value)) return { error: `レビューハーネスの継続情報はオブジェクトである必要があります` };
    if (value.formatVersion !== 1) {
        return { error: `未対応のレビューハーネス継続情報バージョン：${String(value.formatVersion)}` };
    }
    if (value.scenarioId !== "compatibility-review") {
        return { error: `不明なレビューハーネスのシナリオ：${String(value.scenarioId)}` };
    }
    if (value.stage !== "awaiting-restart") {
        return { error: `不明なレビューハーネスの継続段階：${String(value.stage)}` };
    }
    if (typeof value.requestedAt !== "string") {
        return { error: `レビューハーネスのリクエスト時刻はISO形式の日付である必要があります` };
    }
    const requestedAtMs = Date.parse(value.requestedAt);
    if (Number.isNaN(requestedAtMs) || new Date(requestedAtMs).toISOString() !== value.requestedAt) {
        return { error: `レビューハーネスのリクエスト時刻はISO形式の日付である必要があります` };
    }
    if (value.requestId !== `compatibility-review-${value.requestedAt}`) {
        return { error: `レビューハーネスのリクエストIDが所定の継続形式と一致しません` };
    }
    return {
        pendingRun: {
            formatVersion: 1,
            requestId: value.requestId,
            scenarioId: value.scenarioId,
            stage: value.stage,
            requestedAt: value.requestedAt,
        },
    };
}

const PRESERVED_SYNC_SETTING_KEYS = [
    "liveSync",
    "syncOnSave",
    "syncOnEditorSave",
    "syncOnStart",
    "syncOnFileOpen",
    "syncAfterMerge",
    "periodicReplication",
] as const;

const NEW_VAULT_RECOMMENDATION_KEYS = [
    "syncMaxSizeInMB",
    "chunkSplitterVersion",
    "usePluginSyncV2",
    "handleFilenameCaseSensitive",
    "E2EEAlgorithm",
] as const;

type LifecycleSettingKey =
    | (typeof PRESERVED_SYNC_SETTING_KEYS)[number]
    | (typeof NEW_VAULT_RECOMMENDATION_KEYS)[number];
type SettingsForLifecycleInspection = Partial<Pick<ObsidianLiveSyncSettings, LifecycleSettingKey>>;

export function inspectSettingsLifecycle(input: {
    readonly migration: SettingsMigrationState | undefined;
    readonly settings: SettingsForLifecycleInspection;
    readonly newVaultSettings: SettingsForLifecycleInspection;
}): ReviewHarnessScenarioResult {
    if (!input.migration) {
        return {
            status: "failed",
            detail: `設定サービスから移行情報を取得できませんでした。`,
            observations: [],
        };
    }

    const invalidSyncSettings = PRESERVED_SYNC_SETTING_KEYS.filter((key) => typeof input.settings[key] !== "boolean");
    if (invalidSyncSettings.length > 0) {
        return {
            status: "failed",
            detail: `同期項目がないか無効です：${invalidSyncSettings.join(", ")}`,
            observations: [],
        };
    }

    const observations = PRESERVED_SYNC_SETTING_KEYS.map((key) => `${key}=${String(input.settings[key])}`);
    if (!input.migration.isNewVault) {
        return {
            status: "passed",
            detail: `既存のVaultを設定スキーマ${`${input.migration.sourceVersion}`}から${`${input.migration.targetVersion}`}へ読み込みました。`,
            observations,
        };
    }

    const mismatchedRecommendations = NEW_VAULT_RECOMMENDATION_KEYS.filter(
        (key) => input.settings[key] !== input.newVaultSettings[key]
    );
    if (mismatchedRecommendations.length > 0) {
        return {
            status: "failed",
            detail: `新規Vault向け推奨設定と異なる項目：${mismatchedRecommendations.join(", ")}`,
            observations,
        };
    }
    return {
        status: "passed",
        detail: `リモート接続を有効にせず、現在の新規Vault向け推奨設定を読み込みました。`,
        observations,
    };
}

export function inspectCompatibilityReview(input: {
    readonly migration: SettingsMigrationState | undefined;
    readonly reviewInitialised: boolean;
    readonly pendingPause: CompatibilityPause | undefined;
}): ReviewHarnessScenarioResult {
    if (input.migration?.requiresSyncReview && !input.reviewInitialised) {
        return {
            status: "failed",
            detail: `設定の移行には確認が必要ですが、互換性レビューが初期化されていません。`,
            observations: [],
        };
    }

    const observations = [
        `migrationReviewRequired=${String(input.migration?.requiresSyncReview ?? false)}`,
        `compatibilityReviewInitialised=${String(input.reviewInitialised)}`,
        `compatibilityPausePending=${String(input.pendingPause !== undefined)}`,
    ];
    if (input.pendingPause) {
        observations.push(`reasonSources=${input.pendingPause.reasons.map(({ source }) => source).join(",")}`);
        observations.push(`reasonCount=${input.pendingPause.reasons.length}`);
        observations.push(`resumable=${String(input.pendingPause.resumable)}`);
    }
    return {
        status: "passed",
        detail: input.pendingPause
            ? `このデバイスで互換性レビューが保留されています。`
            : `このデバイスで保留中の互換性レビューはありません。`,
        observations,
    };
}

export interface ReviewHarnessReportScenario {
    readonly id: ReviewHarnessScenarioId;
    readonly title: string;
    readonly mode: ReviewHarnessScenarioMode;
    readonly status: ReviewHarnessScenarioStatus;
    readonly detail: string;
    readonly observations?: readonly string[];
}

export interface ReviewHarnessReportInput {
    readonly generatedAt: string;
    readonly environment: {
        readonly pluginVersion: string;
        readonly obsidianVersion: string;
        readonly platform: string;
        readonly userAgent: string;
        readonly viewport: string;
    };
    readonly scenarios: readonly ReviewHarnessReportScenario[];
    readonly transcript: readonly {
        readonly at: string;
        readonly event: string;
        readonly detail?: string;
    }[];
}

function tableCell(value: string): string {
    return value.replace(/\|/gu, "\\|").replace(/\r?\n/gu, "<br>");
}

function table(headers: readonly string[], rows: readonly (readonly string[])[]): string {
    const header = `| ${headers.map(tableCell).join(" | ")} |`;
    const separator = `| ${headers.map(() => "---").join(" | ")} |`;
    const body = rows.map((row) => `| ${row.map(tableCell).join(" | ")} |`);
    return [header, separator, ...body].join("\n");
}

export function formatReviewHarnessReport(input: ReviewHarnessReportInput): string {
    const environment = table(
        ["Field", "Value"],
        [
            ["Plug-in", input.environment.pluginVersion],
            ["Obsidian", input.environment.obsidianVersion],
            ["Platform", input.environment.platform],
            ["User agent", input.environment.userAgent],
            ["Viewport", input.environment.viewport],
        ]
    );
    const scenarios = table(
        ["Scenario", "Mode", "Status", "Detail"],
        input.scenarios.map(({ id, title, mode, status, detail }) => [`${title} (${id})`, mode, status, detail])
    );
    const observations = input.scenarios
        .filter((scenario) => scenario.observations?.length)
        .map(
            ({ title, observations }) =>
                `### ${title}\n\n${observations!.map((value) => `- ${tableCell(value)}`).join("\n")}`
        )
        .join("\n\n");
    return `## Self-hosted LiveSync Review Harness report

Generated at \`${tableCell(input.generatedAt)}\`.

### Environment

${environment}

### Scenarios

${scenarios}

${observations}

<details>
<summary>Event transcript</summary>

\`\`\`json
${JSON.stringify(input.transcript, null, 2)}
\`\`\`
</details>

This report was copied locally and was not transmitted by Self-hosted LiveSync. It intentionally omits Vault identifiers, paths, file names, file contents, remote configuration, and secrets. Review the environment information before posting because a user agent and viewport may identify the device or operating system.
`;
}
