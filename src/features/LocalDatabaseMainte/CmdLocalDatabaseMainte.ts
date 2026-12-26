import { uiText, uiFormat } from "@/common/uiText";
import { sizeToHumanReadable } from "octagonal-wheels/number";
import { $msg } from "@/common/translation";
import {
    EntryTypes,
    LOG_LEVEL_INFO,
    LOG_LEVEL_NOTICE,
    LOG_LEVEL_VERBOSE,
    REMOTE_COUCHDB,
    type DocumentID,
    type EntryDoc,
    type EntryLeaf,
    type MetaEntry,
} from "@vrtmrz/livesync-commonlib/compat/common/types";
import { getNoFromRev } from "@vrtmrz/livesync-commonlib/compat/pouchdb/LiveSyncLocalDB";
import { LiveSyncCommands } from "@/features/LiveSyncCommands";
import { withLock } from "octagonal-wheels/concurrency/lock_v2";
import { arrayToChunkedArray } from "octagonal-wheels/collection";
import { EVENT_REQUEST_PERFORM_GC_V3, eventHub } from "@/common/events";
import type { LiveSyncCouchDBReplicator } from "@vrtmrz/livesync-commonlib/compat/replication/couchdb/LiveSyncReplicator";
import type { ReplicatorInstance } from "@vrtmrz/livesync-commonlib/replication";
import { delay } from "@vrtmrz/livesync-commonlib/compat/common/utils";
import { isNotFoundError } from "@vrtmrz/livesync-commonlib/compat/common/utils.doc";
import { ensureLocalDatabaseMaintenancePrerequisites } from "./maintenancePrerequisites";
// import { _requestToCouchDB } from "@/common/utils";
const DB_KEY_SEQ = "gc-seq";
const DB_KEY_CHUNK_SET = "chunk-set";
const DB_KEY_DOC_USAGE_MAP = "doc-usage-map";
type ChunkID = DocumentID;
type NoteDocumentID = DocumentID;
type Rev = string;

type ChunkUsageMap = Map<NoteDocumentID, Map<Rev, Set<ChunkID>>>;

type CouchDBCompactionReplicator = ReplicatorInstance &
    Pick<LiveSyncCouchDBReplicator, "connectRemoteCouchDBWithSetting">;

type CouchDBGarbageCollectionReplicator = ReplicatorInstance &
    Pick<LiveSyncCouchDBReplicator, "getConnectedDeviceList" | "openOneShotReplication">;

function canCompactCouchDBRemote(replicator: ReplicatorInstance): replicator is CouchDBCompactionReplicator {
    return (
        "connectRemoteCouchDBWithSetting" in replicator &&
        typeof replicator.connectRemoteCouchDBWithSetting === "function"
    );
}

function canRunCouchDBGarbageCollection(
    replicator: ReplicatorInstance
): replicator is CouchDBGarbageCollectionReplicator {
    return (
        "getConnectedDeviceList" in replicator &&
        typeof replicator.getConnectedDeviceList === "function" &&
        "openOneShotReplication" in replicator &&
        typeof replicator.openOneShotReplication === "function"
    );
}

export class LocalDatabaseMaintenance extends LiveSyncCommands {
    onunload(): void {
        // NO OP.
    }
    onload(): void | Promise<void> {
        // NO OP.
        this.services.API.addCommand({
            id: "gc-v3",
            name: `ガベージコレクションV3（上級者向け、ベータ）`,
            icon: "trash-2",
            checkCallback: (checking) => {
                const isApplicableRemote = this.settings.remoteType === REMOTE_COUCHDB;
                if (!this.settings.useEdgeCaseMode || !this._isDatabaseReady() || !isApplicableRemote) {
                    return false;
                }
                if (!checking) {
                    void this.gcv3();
                }
                return true;
            },
        });
        eventHub.onEvent(EVENT_REQUEST_PERFORM_GC_V3, () => this.gcv3());
    }
    async allChunks(includeDeleted: boolean = false) {
        const p = this._progress("", LOG_LEVEL_NOTICE);
        p.log(uiText("Retrieving chunks informations..", "チャンク情報を取得しています…"));
        try {
            const ret = await this.localDatabase.allChunks(includeDeleted);
            return ret;
        } finally {
            p.done();
        }
    }
    get database() {
        return this.localDatabase.localDatabase;
    }
    clearHash() {
        this.localDatabase.clearCaches();
    }

    async confirm(title: string, message: string, affirmative = uiText("Yes", "はい"), negative = uiText("No", "いいえ")) {
        return (
            (await this.core.confirm.askSelectStringDialogue(message, [affirmative, negative], {
                title,
                defaultAction: affirmative,
            })) === affirmative
        );
    }
    async ensureAvailable(operationName: string) {
        return await ensureLocalDatabaseMaintenancePrerequisites({
            operationName,
            settings: this.settings,
            askSelectStringDialogue: this.core.confirm.askSelectStringDialogue.bind(this.core.confirm),
            applyPartial: async (settings, saveImmediately) => {
                await this.core.services.setting.applyPartial(settings, saveImmediately);
                Object.assign(this.core.settings, settings);
            },
        });
    }
    /**
     * Resurrect deleted chunks that are still used in the database.
     */
    async resurrectChunks() {
        if (!(await this.ensureAvailable(uiText("Resurrect Chunks", "チャンクを復元")))) return;
        const { used, existing } = await this.allChunks(true);
        const excessiveDeletions = [...existing]
            .filter(([key, e]) => e._deleted)
            .filter(([key, e]) => used.has(e._id))
            .map(([key, e]) => e);
        const completelyLostChunks = [] as string[];
        // Data lost chunks : chunks that are deleted and data is purged.
        const dataLostChunks = [...existing]
            .filter(([key, e]) => e._deleted && e.data === "")
            .map(([key, e]) => e)
            .filter((e) => used.has(e._id));
        for (const e of dataLostChunks) {
            // Retrieve the data from the previous revision.
            const doc = await this.database.get(e._id, { rev: e._rev, revs: true, revs_info: true, conflicts: true });
            const history = doc._revs_info || [];
            // Chunks are immutable. So, we can resurrect the chunk by copying the data from any of previous revisions.
            let resurrected = null as null | string;
            const availableRevs = history
                .filter((e) => e.status == "available")
                .map((e) => e.rev)
                .sort((a, b) => getNoFromRev(a) - getNoFromRev(b));
            for (const rev of availableRevs) {
                const revDoc = await this.database.get(e._id, { rev: rev });
                if (revDoc.type == "leaf" && revDoc.data !== "") {
                    // Found the data.
                    resurrected = revDoc.data;
                    break;
                }
            }
            // If the data is not found, we cannot resurrect the chunk, add it to the excessiveDeletions.
            if (resurrected !== null) {
                excessiveDeletions.push({ ...e, data: resurrected, _deleted: false });
            } else {
                completelyLostChunks.push(e._id);
            }
        }
        // Chunks to be resurrected.
        const resurrectChunks = excessiveDeletions.filter((e) => e.data !== "").map((e) => ({ ...e, _deleted: false }));

        if (resurrectChunks.length == 0) {
            this._notice(`復元できるチャンクはありません。`);
            return;
        }
        const message = uiFormat(
            "We have following chunks that are deleted but still used in the database.\n\n- Completely lost chunks: {0}\n- Resurrectable chunks: {1}\n\nDo you want to resurrect these chunks?",
            "削除済みのチャンクのうち、データベースでまだ使用されているものがあります。\n\n- 完全に失われたチャンク：{0} 件\n- 復元できるチャンク：{1} 件\n\n復元できるチャンクを復元しますか？",
            completelyLostChunks.length,
            resurrectChunks.length
        );
        if (
            await this.confirm(
                uiText("Resurrect Chunks", "チャンクを復元"),
                message,
                uiText("Resurrect", "復元"),
                $msg("Cancel")
            )
        ) {
            const result = await this.database.bulkDocs(resurrectChunks);
            this.clearHash();
            const resurrectedChunks = result.filter((e) => "ok" in e).map((e) => e.id);
            this._notice(`復元したチャンク：${`${resurrectedChunks.length}`} / ${`${resurrectChunks.length}`}`);
        } else {
            this._notice(`復元操作をキャンセルしました。`);
        }
    }
    /**
     * Commit deletion of files that are marked as deleted.
     * This method makes the deletion permanent, and the files will not be recovered.
     * After this, chunks that are used in the deleted files become ready for compaction.
     */
    async commitFileDeletion() {
        if (!(await this.ensureAvailable(uiText("Delete Files", "ファイルを削除")))) return;
        const p = this._progress("", LOG_LEVEL_NOTICE);
        p.log(uiText("Searching for deleted files..", "削除済みファイルを検索しています…"));
        const docs = await this.database.allDocs<MetaEntry>({ include_docs: true });
        const deletedDocs = docs.rows.filter(
            (e) => (e.doc?.type == "newnote" || e.doc?.type == "plain") && e.doc?.deleted
        );
        if (deletedDocs.length == 0) {
            p.done(uiText("No deleted files found.", "削除済みのファイルはありません。"));
            return;
        }
        p.log(uiFormat("Found {0} deleted files.", "削除済みファイルが {0} 件見つかりました。", deletedDocs.length));

        const message = uiFormat(
            "We have following files that are marked as deleted.\n\n- Deleted files: {0}\n\nAre you sure to delete these files permanently?\n\nNote: **Make sure to synchronise all devices before deletion.**\n\n> [!Note]\n> This operation affects the database permanently. Deleted files will not be recovered after this operation.\n> And, the chunks that are used in the deleted files will be ready for compaction.",
            "削除済みのファイルが {0} 件あります。\n\nこれらのファイルを完全に削除しますか？\n\n**削除する前に必ずすべての端末を同期してください。**\n\n> [!Note]\n> この操作はデータベースを恒久的に変更します。削除したファイルは復元できません。\n> 削除したファイルで使用していたチャンクは圧縮処理の対象になります。",
            deletedDocs.length
        );

        const deletingDocs = deletedDocs.map((e) => ({ ...e.doc, _deleted: true }) as MetaEntry);

        if (await this.confirm(uiText("Delete Files", "ファイルを削除"), message, $msg("Delete"), $msg("Cancel"))) {
            const result = await this.database.bulkDocs(deletingDocs);
            this.clearHash();
            p.done(
                uiFormat(
                    "Deleted {0} / {1} files.",
                    "ファイルを {0} / {1} 件削除しました。",
                    result.filter((e) => "ok" in e).length,
                    deletedDocs.length
                )
            );
        } else {
            p.done(uiText("Deletion operation is cancelled.", "削除をキャンセルしました。"));
        }
    }
    /**
     * Commit deletion of chunks that are not used in the database.
     * This method makes the deletion permanent, and the chunks will not be recovered if the database run compaction.
     * After this, the database can shrink the database size by compaction.
     * It is recommended to compact the database after this operation (History should be kept once before compaction).
     */
    async commitChunkDeletion() {
        if (!(await this.ensureAvailable(uiText("Delete Chunks", "チャンクを削除")))) return;
        const { existing } = await this.allChunks(true);
        const deletedChunks = [...existing].filter(([key, e]) => e._deleted && e.data !== "").map(([key, e]) => e);
        const deletedNotVacantChunks = deletedChunks.map((e) => ({ ...e, data: "", _deleted: true }));
        const size = deletedChunks.reduce((acc, e) => acc + e.data.length, 0);
        const humanSize = sizeToHumanReadable(size);
        const message = uiFormat(
            "We have following chunks that are marked as deleted.\n\n- Deleted chunks: {0} ({1})\n\nAre you sure to delete these chunks permanently?\n\nNote: **Make sure to synchronise all devices before deletion.**\n\n> [!Note]\n> This operation finally reduces the capacity of the remote.",
            "削除済みのチャンクが {0} 件（{1}）あります。\n\nこれらのチャンクを完全に削除しますか？\n\n**削除する前に必ずすべての端末を同期してください。**\n\n> [!Note]\n> この操作でリモートの使用容量が減少します。",
            deletedNotVacantChunks.length,
            humanSize
        );

        if (deletedNotVacantChunks.length == 0) {
            this._notice(`削除済みのチャンクはありません。`);
            return;
        }
        if (await this.confirm(uiText("Delete Chunks", "チャンクを削除"), message, $msg("Delete"), $msg("Cancel"))) {
            const result = await this.database.bulkDocs(deletedNotVacantChunks);
            this.clearHash();
            this._notice(
                `削除したチャンク：${`${result.filter((e) => "ok" in e).length}`} / ${`${deletedNotVacantChunks.length}`}`
            );
        } else {
            this._notice(`削除操作をキャンセルしました。`);
        }
    }
    /**
     * Compact the database.
     * This method removes all deleted chunks that are not used in the database.
     * Make sure all devices are synchronized before running this method.
     */
    async markUnusedChunks() {
        if (!(await this.ensureAvailable(uiText("Mark unused chunks", "未使用のチャンクに印を付ける")))) return;
        const { used, existing } = await this.allChunks();
        const existChunks = [...existing];
        const unusedChunks = existChunks.filter(([key, e]) => !used.has(e._id)).map(([key, e]) => e);
        const deleteChunks = unusedChunks.map((e) => ({
            ...e,
            _deleted: true,
        }));
        const size = deleteChunks.reduce((acc, e) => acc + e.data.length, 0);
        const humanSize = sizeToHumanReadable(size);
        if (deleteChunks.length == 0) {
            this._notice(`未使用のチャンクはありません。`);
            return;
        }
        const message = uiFormat(
            "We have following chunks that are not used from any files.\n\n- Chunks: {0} ({1})\n\nAre you sure to mark these chunks to be deleted?\n\nNote: **Make sure to synchronise all devices before deletion.**\n\n> [!Note]\n> This operation will not reduces the capacity of the remote until permanent deletion.",
            "どのファイルからも参照されていないチャンクが {0} 件（{1}）あります。\n\nこれらのチャンクに削除の印を付けますか？\n\n**削除する前に必ずすべての端末を同期してください。**\n\n> [!Note]\n> 完全に削除するまでリモートの使用容量は減りません。",
            deleteChunks.length,
            humanSize
        );

        if (
            await this.confirm(
                uiText("Mark unused chunks", "未使用のチャンクに印を付ける"),
                message,
                uiText("Mark", "印を付ける"),
                $msg("Cancel")
            )
        ) {
            const result = await this.database.bulkDocs(deleteChunks);
            this.clearHash();
            this._notice(
                `削除対象としてマークしたチャンク：${`${result.filter((e) => "ok" in e).length}`} / ${`${deleteChunks.length}`}`
            );
        }
    }

    async removeUnusedChunks() {
        if (!(await this.ensureAvailable(uiText("Delete unused chunks", "未使用のチャンクを削除")))) return;
        const { used, existing } = await this.allChunks();
        const existChunks = [...existing];
        const unusedChunks = existChunks.filter(([key, e]) => !used.has(e._id)).map(([key, e]) => e);
        const deleteChunks = unusedChunks.map((e) => ({
            ...e,
            data: "",
            _deleted: true,
        }));
        const size = unusedChunks.reduce((acc, e) => acc + e.data.length, 0);
        const humanSize = sizeToHumanReadable(size);
        if (deleteChunks.length == 0) {
            this._notice(`未使用のチャンクはありません。`);
            return;
        }
        const message = uiFormat(
            'We have following chunks that are not used from any files.\n\n- Chunks: {0} ({1})\n\nAre you sure to delete these chunks?\n\nNote: **Make sure to synchronise all devices before deletion.**\n\n> [!Note]\n> Chunks referenced from deleted files are not deleted. Please run "Commit File Deletion" before this operation.',
            "どのファイルからも参照されていないチャンクが {0} 件（{1}）あります。\n\nこれらのチャンクを削除しますか？\n\n**削除する前に必ずすべての端末を同期してください。**\n\n> [!Note]\n> 削除済みのファイルが参照するチャンクは削除されません。先にファイルの削除を確定してください。",
            deleteChunks.length,
            humanSize
        );

        if (
            await this.confirm(
                uiText("Mark unused chunks", "未使用のチャンクに印を付ける"),
                message,
                uiText("Mark", "印を付ける"),
                $msg("Cancel")
            )
        ) {
            const result = await this.database.bulkDocs(deleteChunks);
            this._notice(
                `削除したチャンク：${`${result.filter((e) => "ok" in e).length}`} / ${`${deleteChunks.length}`}`
            );
            this.clearHash();
        }
    }

    async scanUnusedChunks() {
        const kvDB = this.core.kvDB;
        const chunkSet = (await kvDB.get<Set<DocumentID>>(DB_KEY_CHUNK_SET)) || new Set();
        const chunkUsageMap = (await kvDB.get<ChunkUsageMap>(DB_KEY_DOC_USAGE_MAP)) || new Map();
        const KEEP_MAX_REVS = 10;
        const unusedSet = new Set<DocumentID>([...chunkSet]);
        for (const [, revIdMap] of chunkUsageMap) {
            const sortedRevId = [...revIdMap.entries()].sort((a, b) => getNoFromRev(b[0]) - getNoFromRev(a[0]));
            if (sortedRevId.length > KEEP_MAX_REVS) {
                // If we have more revisions than we want to keep, we need to delete the extras
            }
            const keepRevID = sortedRevId.slice(0, KEEP_MAX_REVS);
            keepRevID.forEach((e) => e[1].forEach((ee: DocumentID) => unusedSet.delete(ee)));
        }
        return {
            chunkSet,
            chunkUsageMap,
            unusedSet,
        };
    }
    /**
     * Track changes in the database and update the chunk usage map for garbage collection.
     * Note that this only able to perform without Fetch chunks on demand.
     */
    async trackChanges(fromStart: boolean = false, showNotice: boolean = false) {
        if (!(await this.ensureAvailable(uiText("Track chunk usage", "チャンクの使用状況を追跡")))) return;
        const logLevel = showNotice ? LOG_LEVEL_NOTICE : LOG_LEVEL_INFO;
        const kvDB = this.core.kvDB;

        const previousSeq = fromStart ? "" : await kvDB.get<string>(DB_KEY_SEQ);
        const chunkSet = (await kvDB.get<Set<DocumentID>>(DB_KEY_CHUNK_SET)) || new Set();

        const chunkUsageMap = (await kvDB.get<ChunkUsageMap>(DB_KEY_DOC_USAGE_MAP)) || new Map();

        const db = this.localDatabase.localDatabase;
        const verbose = (msg: string) => this._verbose(msg);

        const processDoc = async (doc: EntryDoc, isDeleted: boolean) => {
            if (!("children" in doc)) {
                return;
            }
            const id = doc._id;
            const rev = doc._rev!;
            const deleted = doc._deleted || isDeleted;
            const softDeleted = doc.deleted;
            const children = (doc.children || []) as DocumentID[];
            if (!chunkUsageMap.has(id)) {
                chunkUsageMap.set(id, new Map<Rev, Set<ChunkID>>());
            }
            for (const chunkId of children) {
                if (deleted) {
                    chunkUsageMap.get(id)!.delete(rev);
                    // chunkSet.add(chunkId as DocumentID);
                } else {
                    if (softDeleted) {
                        //TODO: Soft delete
                        chunkUsageMap.get(id)!.set(rev, (chunkUsageMap.get(id)!.get(rev) || new Set()).add(chunkId));
                    } else {
                        chunkUsageMap.get(id)!.set(rev, (chunkUsageMap.get(id)!.get(rev) || new Set()).add(chunkId));
                    }
                }
            }
            verbose(
                `Tracking chunk: ${id}/${rev} (${doc?.path}), deleted: ${deleted ? "yes" : "no"} Soft-Deleted:${softDeleted ? "yes" : "no"}`
            );
            return await Promise.resolve();
        };
        // let saveQueue = 0;
        const saveState = async (seq: string | number) => {
            await kvDB.set(DB_KEY_SEQ, seq);
            await kvDB.set(DB_KEY_CHUNK_SET, chunkSet);
            await kvDB.set(DB_KEY_DOC_USAGE_MAP, chunkUsageMap);
        };

        const processDocRevisions = async (doc: EntryDoc) => {
            try {
                const oldRevisions = await db.get(doc._id, { revs: true, revs_info: true, conflicts: true });
                const allRevs = oldRevisions._revs_info?.length || 0;
                const info = (oldRevisions._revs_info || [])
                    .filter((e) => e.status == "available" && e.rev != doc._rev)
                    .filter((info) => !chunkUsageMap.get(doc._id)?.has(info.rev));
                const infoLength = info.length;
                this._log(`Found ${allRevs} old revisions for ${doc._id} . ${infoLength} items to check `);
                if (info.length > 0) {
                    const oldDocs = await Promise.all(
                        info
                            .filter((revInfo) => revInfo.status == "available")
                            .map((revInfo) => db.get(doc._id, { rev: revInfo.rev }))
                    ).then((docs) => docs.filter((doc) => doc));
                    for (const oldDoc of oldDocs) {
                        await processDoc(oldDoc, false);
                    }
                }
            } catch (ex) {
                if (isNotFoundError(ex)) {
                    this._log(`No revisions found for ${doc._id}`, LOG_LEVEL_VERBOSE);
                } else {
                    this._log(`Error finding revisions for ${doc._id}`);
                    this._verbose(ex);
                }
            }
        };
        const processChange = async (doc: EntryDoc, isDeleted: boolean, seq: string | number) => {
            if (doc.type === EntryTypes.CHUNK) {
                if (isDeleted) return;
                chunkSet.add(doc._id);
            } else if ("children" in doc) {
                await processDoc(doc, isDeleted);
                await withLock("x-process-doc", async () => await processDocRevisions(doc));
            }
        };
        // Track changes
        let i = 0;
        await db
            .changes({
                since: previousSeq || "",
                live: false,
                conflicts: true,
                include_docs: true,
                style: "all_docs",
                return_docs: false,
            })
            .on("change", async (change) => {
                // handle change
                await processChange(change.doc!, change.deleted ?? false, change.seq);
                if (i++ % 100 == 0) {
                    await saveState(change.seq);
                }
            })
            .on("complete", async (info) => {
                await saveState(info.last_seq);
            });

        // Track all changed docs and new-leafs;

        const result = await this.scanUnusedChunks();

        const message = uiFormat(
            "Total chunks: {0}\nUnused chunks: {1}",
            "総チャンク数：{0}\n未使用のチャンク数：{1}",
            result.chunkSet.size,
            result.unusedSet.size
        );
        this._log(message, logLevel);
    }
    async performGC(showingNotice = false) {
        if (!(await this.ensureAvailable(uiText("Garbage Collection", "ガベージコレクション")))) return;
        await this.trackChanges(false, showingNotice);
        const title = uiText("Are all devices synchronised?", "すべての端末を同期しましたか？");
        const confirmMessage = uiText(
            "This function deletes unused chunks from the device. If there are differences between devices, some chunks may be missing when resolving conflicts.\nBe sure to synchronise before executing.\n\nIf chunks used by current Vault files are deleted, Hatch -> Recreate chunks for current Vault files can recreate them only from files currently present in the Vault. It cannot recover unreadable historical or conflict content.\n\nAre you ready to delete unused chunks?",
            "この端末から未使用のチャンクを削除します。端末間に差異があると、競合を解決する際に必要なチャンクが見つからなくなる場合があります。\n必ず実行前に同期してください。\n\n現在の Vault 内のファイルが使用しているチャンクを削除した場合、Hatch のチャンク再作成機能で、現在 Vault にあるファイルからのみ再作成できます。読み取れない履歴や競合の内容は復元できません。\n\n未使用のチャンクを削除してもよろしいですか？"
        );

        const logLevel = showingNotice ? LOG_LEVEL_NOTICE : LOG_LEVEL_INFO;

        const BUTTON_OK = uiText("Yes, delete chunks", "はい、チャンクを削除します");
        const BUTTON_CANCEL = $msg("Cancel");

        const result = await this.core.confirm.askSelectStringDialogue(
            confirmMessage,
            [BUTTON_OK, BUTTON_CANCEL] as const,
            {
                title,
                defaultAction: BUTTON_CANCEL,
            }
        );
        if (result !== BUTTON_OK) {
            this._log(uiText("User cancelled chunk deletion", "チャンクの削除をキャンセルしました。"), logLevel);
            return;
        }
        const { unusedSet, chunkSet } = await this.scanUnusedChunks();
        const deleteChunks = await this.database.allDocs({
            keys: [...unusedSet],
            include_docs: true,
        });
        for (const chunk of deleteChunks.rows) {
            if ((chunk as { value?: { deleted?: boolean } })?.value?.deleted) {
                chunkSet.delete(chunk.key as DocumentID);
            }
        }
        const deleteDocs = deleteChunks.rows
            .filter((e) => "doc" in e)
            .map((e) => ({
                ...(e as { doc?: EntryLeaf }).doc!,
                _deleted: true,
            }));

        this._log(uiFormat("Deleting chunks: {0}", "チャンクを削除中：{0}", deleteDocs.length), logLevel);
        const deleteChunkBatch = arrayToChunkedArray(deleteDocs, 100);
        let successCount = 0;
        let errored = 0;
        for (const batch of deleteChunkBatch) {
            const results = await this.database.bulkDocs(batch);
            for (const result of results) {
                if ("ok" in result) {
                    chunkSet.delete(result.id as DocumentID);
                    successCount++;
                } else {
                    this._log(`Failed to delete doc: ${result.id}`, LOG_LEVEL_VERBOSE);
                    errored++;
                }
            }
            this._log(
                uiFormat("Deleting chunks: {0} ", "チャンクを削除中：{0}", successCount),
                logLevel,
                "gc-preforming"
            );
        }
        const message = uiFormat(
            "Garbage Collection completed.\nSuccess: {0}, Errored: {1}",
            "ガベージコレクションが完了しました。\n成功：{0} 件、エラー：{1} 件",
            successCount,
            errored
        );
        this._log(message, logLevel);
        const kvDB = this.core.kvDB;
        await kvDB.set(DB_KEY_CHUNK_SET, chunkSet);
    }

    async compactDatabase() {
        const replicator = this.core.replicator;
        if (!canCompactCouchDBRemote(replicator)) return;
        const remote = await replicator.connectRemoteCouchDBWithSetting(this.settings, false, false, true);
        if (!remote) {
            this._notice(`コンパクションのためにリモートへ接続できませんでした。`, "gc-compact");
            return;
        }
        if (typeof remote == "string") {
            this._notice(
                `コンパクションのためにリモートへ接続できませんでした。${remote}`,
                "gc-compact"
            );
            return;
        }
        try {
            const compactResult = await remote.db.compact({
                interval: 1000,
            });
            // Probably no need to wait, but just in case.
            let timeout = 2 * 60 * 1000; // 2 minutes
            for (;;) {
                const status = await remote.db.info();
                if ("compact_running" in status && status?.compact_running) {
                    this._notice(`リモートデータベースでコンパクションを実行中です…`, "gc-compact");
                    await delay(2000);
                    timeout -= 2000;
                    if (timeout <= 0) {
                        this._notice(`リモートデータベースのコンパクションがタイムアウトしました。`, "gc-compact");
                        return;
                    }
                } else {
                    break;
                }
            }
            if (compactResult && "ok" in compactResult) {
                this._notice(`リモートデータベースのコンパクションが完了しました。`, "gc-compact");
            } else {
                this._notice(`リモートデータベースのコンパクションに失敗しました。`, "gc-compact");
            }
        } finally {
            await remote.db.close();
        }
    }

    // /**
    //  * Compact the database by temporarily setting the revision limit to 1.
    //  * @returns
    //  */
    // async compactDatabaseWithRevLimit() {
    //     // Temporarily set revs_limit to 1, perform compaction, and restore the original revs_limit.
    //     // Very dangerous operation, so now suppressed.
    //     return Promise.resolve(false);
    //     const replicator = this.core.replicator as LiveSyncCouchDBReplicator;
    //     const remote = await replicator.connectRemoteCouchDBWithSetting(this.settings, false, false, true);
    //     if (!remote) {
    //         this._notice("Failed to connect to remote for compaction.");
    //         return;
    //     }
    //     if (typeof remote == "string") {
    //         this._notice(`Failed to connect to remote for compaction. ${remote}`);
    //         return;
    //     }
    //     const customHeaders = parseHeaderValues(this.settings.couchDB_CustomHeaders);
    //     const credential = generateCredentialObject(this.settings);
    //     const request = async (path: string, method: string = "GET", body: any = undefined) => {
    //         const req = await _requestToCouchDB(
    //             this.settings.couchDB_URI.replace(/\/+$/, "") +
    //             (this.settings.couchDB_DBNAME ? `/${this.settings.couchDB_DBNAME}` : ""),
    //             credential,
    //             window.origin,
    //             path,
    //             body,
    //             method,
    //             customHeaders
    //         );
    //         return req;
    //     };
    //     let revsLimit = "";
    //     const req = await request(`_revs_limit`, "GET");
    //     if (req.status == 200) {
    //         revsLimit = req.text.trim();
    //         this._info(`Remote database _revs_limit: ${revsLimit}`);
    //     } else {
    //         this._notice(`Failed to get remote database _revs_limit. Status: ${req.status}`);
    //         return;
    //     }
    //     const req2 = await request(`_revs_limit`, "PUT", 1);
    //     if (req2.status == 200) {
    //         this._info(`Set remote database _revs_limit to 1 for compaction.`);
    //     }
    //     try {
    //         await this.compactDatabase();
    //     } finally {
    //         // Restore revs_limit
    //         if (revsLimit) {
    //             const req3 = await request(`_revs_limit`, "PUT", parseInt(revsLimit));
    //             if (req3.status == 200) {
    //                 this._info(`Restored remote database _revs_limit to ${revsLimit}.`);
    //             } else {
    //                 this._notice(
    //                     `Failed to restore remote database _revs_limit. Status: ${req3.status} / ${req3.text}`
    //                 );
    //             }
    //         }
    //     }
    // }
    async gcv3() {
        const replicator = this.core.replicator;
        if (this.settings.remoteType !== REMOTE_COUCHDB || !canRunCouchDBGarbageCollection(replicator)) return;
        if (!(await this.ensureAvailable(uiText("Garbage Collection", "ガベージコレクション")))) return;
        // Start one-shot replication to ensure all changes are synced before GC.
        const r0 = await replicator.openOneShotReplication(this.settings, false, false, "sync");
        if (!r0) {
            this._notice(`ガベージコレクション前の一回限りの同期を開始できなかったため、ガベージコレクションを中止しました。`);
            return;
        }

        // Delete the chunk, but first verify the following:
        // Fetch the list of accepted nodes from the replicator.
        const OPTION_CANCEL = $msg("Cancel Garbage Collection");
        const info = await replicator.getConnectedDeviceList();
        if (!info) {
            this._notice(`接続中の端末情報が見つからなかったため、ガベージコレクションを中止しました。`);
            return;
        }
        const { accepted_nodes, node_info } = info;
        //1. Compare accepted_nodes and node_info, and confirm whether it is acceptable to delete nodes not present in node_info.
        const infoMissingNodes = [] as string[];
        for (const node of accepted_nodes) {
            if (!(node in node_info)) {
                infoMissingNodes.push(node);
            }
        }
        if (infoMissingNodes.length > 0) {
            const message = uiFormat(
                "The following accepted nodes are missing its node information:\n- {0}\n\nThis indicates that they have not been connected for some time or have been left on an older version.\nIt is preferable to update all devices if possible. If you have any devices that are no longer in use, you can clear all accepted nodes by locking the remote once.",
                "次の承認済み端末の情報がありません。\n- {0}\n\n長期間接続されていないか、古いバージョンのままの可能性があります。可能であれば、すべての端末を更新してください。使用していない端末がある場合は、リモートを一度ロックすると、承認済み端末の一覧を消去できます。",
                infoMissingNodes.join("\n- ")
            );

            const OPTION_IGNORE = $msg("Ignore and Proceed");
            // const OPTION_DELETE = "Delete them and proceed";
            const buttons = [OPTION_CANCEL, OPTION_IGNORE] as const;
            const result = await this.core.confirm.askSelectStringDialogue(message, buttons, {
                title: $msg("Node Information Missing"),
                defaultAction: OPTION_CANCEL,
            });
            if (result === OPTION_CANCEL) {
                this._notice(`ユーザーによりガベージコレクションをキャンセルしました。`);
                return;
            } else if (result === OPTION_IGNORE) {
                this._notice(`不足しているノードを無視してガベージコレクションを続行します。`);
            }
        }

        //2. Check whether the progress values in NodeData are roughly the same (only the numerical part is needed).
        const progressValues = Object.values(node_info).map((entry) => {
            const progress = typeof entry.progress === "string" ? entry.progress.split("-")[0] : "";
            return /^\d+$/u.test(progress) ? Number(progress) : Number.NaN;
        });
        if (progressValues.length === 0 || progressValues.some((progress) => !Number.isSafeInteger(progress))) {
            this._notice(`接続中の端末情報が見つからなかったため、ガベージコレクションを中止しました。`);
            return;
        }
        const maxProgress = Math.max(...progressValues);
        const minProgress = Math.min(...progressValues);
        const progressDifference = maxProgress - minProgress;
        const OPTION_PROCEED = $msg("Proceed Garbage Collection");
        //   - If they differ significantly, the node may not have completed synchronisation, potentially causing conflicts. Display a confirmation dialog as a precaution.
        // - If they are not significantly different, display the standard confirmation dialogue message.

        const detail = uiFormat(
            "> [!INFO]- The connected devices have been detected as follows:\n{0}\n",
            "> [!INFO]- 検出された接続端末\n{0}\n",
            Object.entries(node_info)
                .map(([nodeId, nodeData]) =>
                    uiFormat(
                        "> - Device: {0} (Node ID: {1})\n>   - Obsidian version: {2}\n>   - Plug-in version: {3}\n>   - Progress: {4}",
                        "> - 端末：{0}（ノード ID：{1}）\n>   - Obsidian のバージョン：{2}\n>   - プラグインのバージョン：{3}\n>   - 進捗：{4}",
                        nodeData.device_name,
                        nodeId,
                        nodeData.app_version,
                        nodeData.plugin_version,
                        nodeData.progress.split("-")[0]
                    )
                )
                .join("\n")
        );
        const message =
            progressDifference != 0
                ? uiFormat(
                      "Some devices have differing progress values (max: {0}, min: {1}).\nThis may indicate that some devices have not completed synchronisation, which could lead to conflicts. Strongly recommend confirming that all devices are synchronised before proceeding.",
                      "端末間で進捗が異なります（最大：{0}、最小：{1}）。\n一部の端末で同期が完了しておらず、競合が発生する可能性があります。続行する前にすべての端末の同期が完了していることを確認するよう強くお勧めします。",
                      maxProgress,
                      minProgress
                  )
                : uiFormat(
                      "All devices have the same progress value ({0}). Your devices seem to be synchronised. And be able to proceed with Garbage Collection.",
                      "すべての端末の進捗が一致しています（{0}）。同期が完了していると考えられるため、ガベージコレクションを続行できます。",
                      maxProgress
                  );
        const buttons = [OPTION_PROCEED, OPTION_CANCEL] as const;
        const defaultAction = progressDifference != 0 ? OPTION_CANCEL : OPTION_PROCEED;
        const result = await this.core.confirm.askSelectStringDialogue(message + "\n\n" + detail, buttons, {
            title: $msg("Garbage Collection Confirmation"),
            defaultAction,
        });
        if (result !== OPTION_PROCEED) {
            this._notice(`ユーザーによりガベージコレクションをキャンセルしました。`);
            return;
        }
        this._notice(`ガベージコレクションを続行します。`);
        //-  3. Once OK is confirmed in the dialogue, execute the chunk deletion. This is performed on the local database and immediately reflected on the remote. After reflecting on the remote, perform compaction.
        const gcStartTime = Date.now();
        // Perform Garbage Collection (new implementation).
        const localDatabase = this.localDatabase.localDatabase;
        // Use the revision-aware reachability scan. Reading only winning revisions
        // would make chunks used exclusively by live conflict branches look unused.
        const { used: usedChunks, existing: allChunks } = await this.localDatabase.allChunks();
        this._notice(
            `ガベージコレクションのスキャンが完了しました。総チャンク数：${`${allChunks.size}`}、使用中のチャンク数：${`${usedChunks.size}`}`,
            "gc-scanning"
        );

        const unusedChunks = [...allChunks.entries()].filter(([chunkId]) => !usedChunks.has(chunkId));
        this._notice(
            `削除する未使用チャンクを ${`${unusedChunks.length}`} 件検出しました。`,
            "gc-scanning"
        );
        const deleteChunkDocs = unusedChunks.map(
            ([chunkId, chunk]) =>
                ({
                    _id: chunkId as DocumentID,
                    _deleted: true,
                    _rev: chunk._rev,
                }) as EntryLeaf
        );
        const response = await localDatabase.bulkDocs(deleteChunkDocs);
        const deletedCount = response.filter((e) => "ok" in e).length;
        const gcEndTime = Date.now();
        this._notice(
            `ガベージコレクションが完了しました。削除したチャンク：${`${deletedCount}`} / ${`${unusedChunks.length}`}。所要時間：${`${(gcEndTime - gcStartTime) / 1000}`} 秒。`
        );
        // Send changes to remote
        const r = await replicator.openOneShotReplication(this.settings, false, false, "pushOnly");
        // Wait for replication to complete
        if (!r) {
            this._notice(`ガベージコレクション後の同期を開始できませんでした。`);
            return;
        }
        // Perform compaction
        await this.compactDatabase();
        this.clearHash();
    }
}
