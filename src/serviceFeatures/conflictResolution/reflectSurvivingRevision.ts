import { uiFormat } from "@/common/uiText";
import { LOG_LEVEL_NOTICE, type FilePathWithPrefix } from "@vrtmrz/livesync-commonlib/compat/common/types";
import type { DatabaseFileAccess } from "@vrtmrz/livesync-commonlib/compat/interfaces/DatabaseFileAccess";
import type { IFileHandler } from "@vrtmrz/livesync-commonlib/compat/interfaces/FileHandler";
import type { IPathService } from "@vrtmrz/livesync-commonlib/compat/services/base/IService";
import type { LogFunction } from "@vrtmrz/livesync-commonlib/compat/services/lib/logUtils";
import { parseDocumentPath, splitDocumentPath } from "@vrtmrz/livesync-commonlib/storage";

interface SurvivingRevisionReflectionDependencies {
    readonly databaseFileAccess: Pick<DatabaseFileAccess, "fetchEntryMeta" | "readRevisionPath">;
    readonly fileHandler: Pick<IFileHandler, "dbToStorage">;
    readonly path: Pick<IPathService, "path2id">;
    readonly log: LogFunction;
}

/**
 * Read the surviving revision and reflect it when its recorded path still identifies the same document.
 * Return false if metadata is unavailable, the path identifies another document, or the Vault write is refused.
 * I/O exceptions propagate to the caller.
 */
export async function reflectSurvivingRevision(
    dependencies: SurvivingRevisionReflectionDependencies,
    lookupPath: FilePathWithPrefix
): Promise<boolean> {
    const remaining = await dependencies.databaseFileAccess.fetchEntryMeta(lookupPath, undefined, true);
    if (remaining === false) {
        dependencies.log(
            uiFormat(
                "Could not read the resolved revision of {0}",
                "{0} の競合解決後のリビジョンを読み取れませんでした。",
                lookupPath
            ),
            LOG_LEVEL_NOTICE
        );
        return false;
    }

    // Prefer the spelling recorded on the surviving revision when the host can read it.
    let storedPath: string | undefined;
    if (remaining._rev && dependencies.databaseFileAccess.readRevisionPath) {
        storedPath = await dependencies.databaseFileAccess.readRevisionPath(remaining._id, remaining._rev);
    }
    const documentPath = parseDocumentPath(storedPath || remaining.path || lookupPath);
    // The lookup path already identifies this document. Only a different spelling needs an ID check.
    if (documentPath !== lookupPath) {
        const documentId = await dependencies.path.path2id(documentPath);
        // Under case-sensitive IDs the old spelling may now identify another Vault file.
        if (documentId !== remaining._id) {
            dependencies.log(
                uiFormat(
                    "Skipped writing '{0}' because the document IDs differ.",
                    "文書 ID が異なるため、「{0}」の書き込みをスキップしました。",
                    documentPath
                ),
                LOG_LEVEL_NOTICE
            );
            return false;
        }
    }

    const { path: filePath } = splitDocumentPath(documentPath);
    if (!(await dependencies.fileHandler.dbToStorage(documentPath, filePath, true))) {
        dependencies.log(
            uiFormat(
                "Could not write the resolved content to the storage: {0}",
                "競合解決後の内容をストレージに書き込めませんでした：{0}",
                lookupPath
            ),
            LOG_LEVEL_NOTICE
        );
        return false;
    }
    return true;
}
