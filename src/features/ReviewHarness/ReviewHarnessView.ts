import { ItemView, Notice, Setting, type WorkspaceLeaf } from "@/deps";
import { LOG_LEVEL_NOTICE, Logger } from "octagonal-wheels/common/logger";
import {
    REVIEW_HARNESS_SCENARIOS,
    type ReviewHarnessScenarioId,
    type ReviewHarnessScenarioStatus,
} from "./reviewHarnessContract";
import type { DatabaseProbeAction, DatabaseProbeMode, DatabaseProbeSnapshot } from "./reviewHarnessDatabaseProbeTypes";
import type { ReviewHarnessController } from "./reviewHarnessController";

export const VIEW_TYPE_REVIEW_HARNESS = "self-hosted-livesync-review-harness";

const STATUS_LABELS: Record<ReviewHarnessScenarioStatus, string> = {
    idle: "未実行",
    queued: "待機中",
    running: "実行中",
    "waiting-for-user": "レビュー待ち",
    passed: "成功",
    observed: "確認済み",
    failed: "失敗",
    "not-observed": "未確認",
    unsupported: "未対応",
    cancelled: "キャンセル済み",
};
const MODE_LABELS = {
    automatic: `自動`,
    guided: `ガイド付き`,
    manual: `手動`,
} as const;
const ACCESS_LABELS = {
    "dedicated-database-fixtures": "専用のテスト用データベース",
    "dedicated-vault-fixtures": `専用Vault内のテスト用ファイル`,
    "device-local-state": `このデバイス内の状態`,
    "read-only": `読み取り専用`,
} as const;

const DATABASE_PROBE_ACTION_LABELS: Record<DatabaseProbeAction, string> = {
    "close-native": "テスト用接続を閉じる",
    check: "接続を確認",
    reopen: "明示的に再接続を試す",
    finish: "観測を終了",
    cancel: "診断をキャンセル",
};

function databaseProbeModeForScenario(id: ReviewHarnessScenarioId): DatabaseProbeMode | null {
    if (id === "database-connection-loss") {
        return "controlled";
    }
    if (id === "database-background-events") {
        return "background";
    }
    return null;
}

function isDatabaseProbeActive(phase: string | undefined): boolean {
    return phase === "preparing" || phase === "observing" || phase === "checking" || phase === "finishing";
}

export class ReviewHarnessView extends ItemView {
    override icon = "test-tube-2";
    override navigation = true;
    private unsubscribe: (() => void) | undefined;

    constructor(
        leaf: WorkspaceLeaf,
        private readonly controller: ReviewHarnessController
    ) {
        super(leaf);
    }

    getViewType(): string {
        return VIEW_TYPE_REVIEW_HARNESS;
    }

    getDisplayText(): string {
        return `Self-hosted LiveSyncレビューハーネス`;
    }

    override async onOpen(): Promise<void> {
        this.unsubscribe = this.controller.subscribe(() => this.render());
        this.render();
        await Promise.resolve();
    }

    override async onClose(): Promise<void> {
        this.unsubscribe?.();
        this.unsubscribe = undefined;
        await Promise.resolve();
    }

    private addActionButton(
        setting: Setting,
        label: string,
        testId: string,
        action: () => void | Promise<void>,
        cta = false,
        disabled = false
    ): void {
        setting.addButton((button) => {
            button.setButtonText(label);
            if (cta) button.setCta();
            button.setDisabled(disabled);
            button.buttonEl.dataset.testid = testId;
            button.onClick(() => void action());
        });
    }

    private renderScenario(id: ReviewHarnessScenarioId): void {
        const scenario = REVIEW_HARNESS_SCENARIOS.find((candidate) => candidate.id === id)!;
        const snapshot = this.controller.snapshot();
        const result = snapshot.results[id];
        const probeMode = databaseProbeModeForScenario(id);
        const databaseProbe = snapshot.databaseProbe;
        const matchingProbe = probeMode !== null && databaseProbe?.mode === probeMode ? databaseProbe : null;
        const probeActive = isDatabaseProbeActive(databaseProbe?.phase);
        const setting = new Setting(this.contentEl)
            .setName(scenario.title)
            .setDesc(
                `${scenario.description} モード：${MODE_LABELS[scenario.mode]}。アクセス：${ACCESS_LABELS[scenario.access]}。`
            )
            .setClass("sls-review-harness__scenario");
        setting.settingEl.dataset.testid = `review-harness-scenario-${id}`;

        this.addActionButton(
            setting,
            id === "compatibility-review" ? "レビューを開始" : probeMode ? "診断を開始" : "実行",
            `review-harness-run-${id}`,
            () => this.controller.runScenario(id),
            false,
            snapshot.running || probeActive
        );

        const resultEl = this.contentEl.createDiv({ cls: "sls-review-harness__result" });
        resultEl.dataset.testid = `review-harness-result-${id}`;
        resultEl.createEl("strong", { text: `${STATUS_LABELS[result.status]}: ` });
        resultEl.appendText(result.detail);
        if (result.observations.length > 0 && !matchingProbe) {
            const observations = resultEl.createEl("ul");
            for (const observation of result.observations) observations.createEl("li", { text: observation });
        }

        if (matchingProbe) {
            this.renderDatabaseProbeGuide(id, matchingProbe);
        }

        if (id === "database-transaction-abort" && this.controller.canRestartAfterDatabaseAbortDiagnostic) {
            const actions = new Setting(this.contentEl)
                .setName("Obsidian を再起動する前にレポートをコピーしてください")
                .setDesc("ボタンを押したときだけ再起動します。")
                .setClass("sls-review-harness__actions");
            this.addActionButton(actions, "Obsidian を再起動", "review-harness-abort-restart", () =>
                this.controller.restartAfterDatabaseAbortDiagnostic()
            );
        }

        if (id === "compatibility-review" && result.status === "waiting-for-user") {
            const actions = new Setting(this.contentEl).setClass("sls-review-harness__actions");
            this.addActionButton(
                actions,
                `互換性レビューを開く`,
                "review-harness-open-compatibility-review",
                () => this.controller.openCompatibilityReview(),
                true,
                snapshot.running || probeActive
            );
            this.addActionButton(
                actions,
                "再起動して戻る",
                "review-harness-restart",
                () =>
                    this.controller
                        .prepareCompatibilityReviewRestart()
                        .catch((error) => Logger(error, LOG_LEVEL_NOTICE)),
                false,
                snapshot.running || probeActive
            );
        }
    }

    private renderDatabaseProbeGuide(id: ReviewHarnessScenarioId, probe: DatabaseProbeSnapshot): void {
        const guide = this.contentEl.createDiv({ cls: "sls-review-harness__database-guide" });
        guide.dataset.testid = `review-harness-database-guide-${id}`;
        guide.createEl("strong", { text: "現在の手順" });
        guide.createEl("p", { text: probe.instruction });
        guide.createEl("strong", { text: "期待される結果" });
        guide.createEl("p", { text: probe.expected });

        if (probe.availableActions.length > 0) {
            const actions = new Setting(guide)
                .setName("データベースの診断操作")
                .setClass("sls-review-harness__actions");
            for (const action of probe.availableActions) {
                this.addActionButton(
                    actions,
                    DATABASE_PROBE_ACTION_LABELS[action],
                    `review-harness-database-${action}`,
                    () => this.controller.performDatabaseProbeAction(action),
                    action === "finish"
                );
            }
        }

        if (probe.result.observations.length > 0) {
            const observations = guide.createDiv({ cls: "sls-review-harness__observations" });
            observations.createEl("strong", { text: "観測中の情報" });
            const list = observations.createEl("ul");
            for (const observation of probe.result.observations) {
                list.createEl("li", { text: observation });
            }
        }
    }

    private render(): void {
        const scrollTop = this.contentEl.scrollTop;
        this.contentEl.empty();
        this.contentEl.addClass("sls-review-harness");
        this.contentEl.dataset.testid = "review-harness";
        this.contentEl.createEl("h2", { text: `Self-hosted LiveSyncレビューハーネス` });
        this.contentEl.createEl("p", {
            text: "専用のテスト Vault を使用してください。読み取り専用のシナリオにはその旨が表示されます。Vault の往復確認では確認後に固定のテスト用ツリーへ書き込み、終了時に削除します。データベースの診断には専用のテスト用データベースを使い、実際の環境の復旧は行いません。任意のコマンド、パス、コード、リモート認証情報は受け付けません。",
            cls: "sls-review-harness__warning",
        });
        this.contentEl.createEl("p", {
            text: `自動テストではローカルの契約を検査します。ガイド付き互換性レビューでは、通常の起動時と同じデバイス内の一時停止と明示的な操作を使用します。実際のP2P通信はCompose E2Eテストで引き続き確認されます。`,
        });

        const snapshot = this.controller.snapshot();
        if (snapshot.continuationError) {
            this.contentEl.createEl("p", {
                text: `継続情報のエラー：${snapshot.continuationError}`,
                cls: "sls-review-harness__error",
            });
        } else if (snapshot.resumedRequestId) {
            const resumed = this.contentEl.createEl("p", {
                text: `再起動後の一度限りの継続情報を読み込みました。以下のガイド付きレビューを完了してください。`,
                cls: "sls-review-harness__resumed",
            });
            resumed.dataset.testid = "review-harness-resumed";
        }

        const probeActive = isDatabaseProbeActive(snapshot.databaseProbe?.phase);
        const suiteActions = new Setting(this.contentEl)
            .setName("レビュー一式")
            .setDesc(
                snapshot.running
                    ? `${snapshot.current ?? "シナリオ"}を実行中です。`
                    : probeActive
                      ? "データベースを診断中です。別のシナリオを実行する前に、診断を終了するかキャンセルしてください。"
                      : "実行する範囲を選択してください。"
            )
            .setClass("sls-review-harness__actions");
        this.addActionButton(
            suiteActions,
            "自動",
            "review-harness-run-automatic",
            () => this.controller.runAutomaticScenarios(),
            false,
            snapshot.running || probeActive
        );
        this.addActionButton(
            suiteActions,
            "全項目をレビュー",
            "review-harness-run-full",
            () => this.controller.runAllScenarios(),
            false,
            snapshot.running || probeActive
        );
        this.addActionButton(suiteActions, `Markdownレポートをコピー`, "review-harness-copy-report", async () => {
            await this.controller.copyReport();
            new Notice(`レビューハーネスのMarkdownレポートをコピーしました。`);
        });

        this.contentEl.createEl("h3", { text: `シナリオ` });
        for (const { id } of REVIEW_HARNESS_SCENARIOS) this.renderScenario(id);

        this.contentEl.createEl("p", {
            text: `レポートはローカルでコピーされ、送信されません。Vaultの識別子、パス、内容、リモート設定、機密情報は含まれません。`,
            cls: "sls-review-harness__privacy",
        });
        this.contentEl.scrollTop = scrollTop;
    }
}
