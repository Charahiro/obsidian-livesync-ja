import { deepStrictEqual } from "node:assert";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import {
    enablePluginAndSave,
    ensurePluginLoaded,
    installBuiltPlugin,
    launchObsidian,
    preseedLocalStorage,
    preseedTrustedVaultState,
    trustVaultIfPrompted,
    waitForObsidianPageVault,
    waitForObsidianUiIdle,
    waitForPluginCatalogue,
    waitForPluginReady,
} from "@vrtmrz/obsidian-test-session";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { parse } from "yaml";
import { ConnectionStringParser } from "@vrtmrz/livesync-commonlib/compat/common/ConnectionString";
import {
    DEFAULT_SETTINGS,
    REMOTE_COUCHDB,
    type ObsidianLiveSyncSettings,
} from "@vrtmrz/livesync-commonlib/compat/common/types";
import { deriveIdKey } from "@vrtmrz/livesync-commonlib/settings";
import { evalObsidianJson, runObsidianCli } from "../runner/cli.ts";
import { discoverObsidianCli, requireObsidianBinary } from "../runner/environment.ts";
import { assertEqual } from "../runner/liveSyncWorkflow.ts";
import { startObsidianLiveSyncSession, type StartObsidianLiveSyncSessionOptions } from "../runner/session.ts";
import { waitForVisibleObsidianDialogue, withObsidianPage } from "../runner/ui.ts";
import { createTemporaryVault } from "../runner/vault.ts";

process.env.E2E_OBSIDIAN_CLI_TIMEOUT_MS ??= "30000";
const uiTimeoutMs = Number(process.env.E2E_OBSIDIAN_SETTINGS_TIMEOUT_MS ?? 10000);
const sourcePassphrase = "e2e-markdown-source-settings-passphrase";
const receiverPassphrase = "e2e-markdown-receiver-settings-passphrase";
const diagnosticsDirectory = process.env.E2E_OBSIDIAN_DIAGNOSTICS_DIR ?? join(tmpdir(), "obsidian-livesync-e2e");
const ordinarySettings = {
    showVerboseLog: true,
    batchSaveMinimumDelay: 7,
    batchSaveMaximumDelay: 19,
};
const credentialKeys = [
    "couchDB_USER",
    "couchDB_PASSWORD",
    "couchDB_CustomHeaders",
    "jwtKey",
    "jwtKid",
    "jwtSub",
    "accessKey",
    "secretKey",
    "bucketCustomHeaders",
    "passphrase",
    "idDerivationKey",
    "P2P_passphrase",
] as const;
const connectionContextKeys = ["couchDB_URI", "couchDB_DBNAME", "endpoint", "bucket", "region"] as const;
const protectedConnectionKeys = [
    "couchDB_URI",
    "couchDB_USER",
    "couchDB_PASSWORD",
    "couchDB_DBNAME",
    "couchDB_CustomHeaders",
    "jwtKey",
    "jwtKid",
    "jwtSub",
    "accessKey",
    "secretKey",
    "bucket",
    "endpoint",
    "bucketCustomHeaders",
];

// The shared session sends a second open URI via the CLI. On Windows that could reach a personal instance.
async function startWindowsSession({
    binary,
    vault,
    pluginData,
    localStorageEntries,
}: StartObsidianLiveSyncSessionOptions) {
    const pluginId = "obsidian-livesync";
    const cliEnv = {
        ...process.env,
        APPDATA: vault.xdgConfigPath,
        LOCALAPPDATA: vault.xdgCachePath,
        USERPROFILE: vault.homePath,
        HOME: vault.homePath,
        XDG_CONFIG_HOME: vault.xdgConfigPath,
        XDG_CACHE_HOME: vault.xdgCachePath,
        XDG_DATA_HOME: vault.xdgDataPath,
        E2E_OBSIDIAN_ARGS: "",
        E2E_OBSIDIAN_USE_USER_DATA_DIR: "true",
    };
    await installBuiltPlugin(vault.path, {
        pluginId,
        artifactRoot: process.cwd(),
        pluginData,
        enableOnStartup: !localStorageEntries,
    });
    const endpoint = join(vault.userDataPath, "DevToolsActivePort");
    await rm(endpoint, { force: true });
    const child = await launchObsidian({
        binary,
        vaultPath: vault.path,
        userDataPath: vault.userDataPath,
        env: cliEnv,
        remoteDebuggingPort: 0,
    });
    try {
        const port = await waitFor(
            "the temporary profile's debugging port",
            async () => Number((await readFile(endpoint, "utf8")).split("\n")[0]),
            (value) => Number.isInteger(value) && value > 0 && value <= 65535
        );
        await withObsidianPage(port, async (page) => {
            const browser = page.context().browser();
            if (!browser) throw new Error("Missing test browser");
            const cdp = await browser.newBrowserCDPSession();
            const { processInfo } = await cdp.send("SystemInfo.getProcessInfo");
            const owner = processInfo.find((entry) => entry.type === "browser");
            if (!owner || owner.id !== child.process.pid) throw new Error("Unexpected Obsidian process");
            await waitForObsidianPageVault(page, vault.path);
        });
        await preseedTrustedVaultState(port, vault.id);
        if (localStorageEntries) {
            await withObsidianPage(port, (page) => preseedLocalStorage(page, localStorageEntries));
        }
        await trustVaultIfPrompted(port);
        await waitForPluginCatalogue(port, pluginId);
        if (localStorageEntries) await enablePluginAndSave(port, pluginId);
        else await ensurePluginLoaded(port, pluginId);
        await waitForPluginReady(port, pluginId);
        await waitForObsidianUiIdle(port);
        const app = {
            async stop() {
                try {
                    await withObsidianPage(port, async (page) => {
                        await waitForObsidianPageVault(page, vault.path);
                        await page.close();
                    });
                } finally {
                    await child.stop();
                }
            },
        };
        return { app, cliEnv, remoteDebuggingPort: port };
    } catch (error) {
        await child.stop();
        throw error;
    }
}

async function startSession(options: StartObsidianLiveSyncSessionOptions) {
    const { vault, cliBinary } = options;
    const session =
        process.platform === "win32" ? await startWindowsSession(options) : await startObsidianLiveSyncSession(options);
    let useTestPage = false;
    async function evaluate<T>(expression: string, probe = false): Promise<T> {
        if (process.platform !== "win32") return evalObsidianJson<T>(cliBinary, expression, session.cliEnv);
        // The Windows CLI may connect to an existing instance. Check the full path before any operation.
        const expected = JSON.stringify(vault.path.split("\\").join("/").toLowerCase());
        const code = `(()=>{if(app.vault.adapter.getBasePath().replaceAll(String.fromCharCode(92),"/").toLowerCase()!==${expected})throw Error("Unexpected Vault");return (${expression})})()`;
        if (!useTestPage) {
            const result = await runObsidianCli(
                cliBinary,
                [`vault=${basename(vault.path)}`, "eval", `code=${code}`],
                session.cliEnv
            );
            if (result.code === 0 && result.stdout.startsWith("=> ")) return JSON.parse(result.stdout.slice(3)) as T;
            // Never replay a write, a path mismatch or an ambiguous CLI failure.
            if (!probe || result.code !== 0 || result.stderr.trim() || result.stdout.trim() !== "Vault not found.") {
                throw new Error(
                    `Obsidian CLI evaluation failed (exit ${result.code}): ${result.stderr || result.stdout}`
                );
            }
            console.log("Obsidian.com could not see the temporary Vault. Using its verified test window.");
            useTestPage = true;
        }
        return withObsidianPage(session.remoteDebuggingPort, async (page) => {
            await waitForObsidianPageVault(page, vault.path);
            return JSON.parse(await page.evaluate<string>(code)) as T;
        });
    }
    if (process.platform === "win32") {
        try {
            assertEqual(await evaluate<boolean>("JSON.stringify(true)", true), true, "Temporary Vault probe failed.");
        } catch (error) {
            await session.app.stop();
            throw error;
        }
    }
    return { ...session, evaluate, vaultPath: vault.path };
}

type ObsidianLiveSyncSession = Awaited<ReturnType<typeof startSession>>;

async function readCurrentSettings(session: ObsidianLiveSyncSession) {
    const current = "app.plugins.plugins['obsidian-livesync'].core.services.setting.currentSettings()";
    if (process.platform === "win32") {
        // Registration precedes settings initialisation. Allow the protected fields and local storage to settle.
        const timeout = Number(process.env.E2E_OBSIDIAN_FILE_TIMEOUT_MS ?? 15000);
        return session.evaluate<ObsidianLiveSyncSettings>(
            [
                "(async()=>{",
                "const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));",
                `const deadline=Date.now()+${timeout};`,
                `while(${current}===undefined){`,
                "if(Date.now()>=deadline)throw Error('Settings initialisation timed out');",
                "await delay(250);}",
                "await delay(3000);",
                `return JSON.stringify(${current});})()`,
            ].join("")
        );
    }
    return session.evaluate<ObsidianLiveSyncSettings>(`JSON.stringify(${current})`);
}

async function readPersistedSettings(vaultPath: string): Promise<Record<string, unknown>> {
    return JSON.parse(
        await readFile(join(vaultPath, ".obsidian", "plugins", "obsidian-livesync", "data.json"), "utf8")
    );
}

async function waitFor<T>(description: string, read: () => Promise<T>, ready: (value: T) => boolean): Promise<T> {
    const deadline = Date.now() + Number(process.env.E2E_OBSIDIAN_FILE_TIMEOUT_MS ?? 15000);
    let lastError: unknown;
    while (Date.now() < deadline) {
        try {
            const value = await read();
            if (ready(value)) return value;
        } catch (error) {
            lastError = error;
        }
        await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error(`Timed out waiting for ${description}: ${String(lastError)}`);
}

function assertEmptyReceiver(settings: ObsidianLiveSyncSettings) {
    for (const key of [...credentialKeys, ...connectionContextKeys]) {
        assertEqual(settings[key], DEFAULT_SETTINGS[key], `The receiver already had ${key}.`);
    }
    assertEqual(settings.idDerivationVersion, 0, "The receiver already had an independent ID key.");
    deepStrictEqual(settings.remoteConfigurations, {}, "The receiver already had connection profiles.");
    assertEqual(settings.activeConfigurationId, "", "The receiver already had a selected connection.");
    assertEqual(settings.P2P_ActiveRemoteConfigurationId, "", "The receiver already had a selected P2P connection.");
    assertEqual(settings.settingSyncFile, "", "The receiver already had setting Markdown enabled.");
    assertEqual(settings.showVerboseLog, false, "The receiver already had the ordinary setting fixture.");
}

function assertImportedSettings(
    settings: ObsidianLiveSyncSettings,
    source: ObsidianLiveSyncSettings,
    includeCredentials: boolean,
    settingPath: string
) {
    for (const [key, value] of Object.entries(ordinarySettings)) {
        assertEqual(settings[key as keyof ObsidianLiveSyncSettings], value, `Imported ${key} differs.`);
    }
    assertEqual(settings.settingSyncFile, settingPath, "The imported Markdown path differs.");
    assertEqual(settings.writeCredentialsForSettingSync, includeCredentials, "The credential export flag differs.");
    assertEqual(settings.remoteType, REMOTE_COUCHDB, "The imported remote type differs.");
    assertEqual(settings.configPassphraseStore, "LOCALSTORAGE", "The settings protection mode differs.");
    for (const key of connectionContextKeys) {
        assertEqual(settings[key], source[key], `Imported connection context ${key} differs.`);
    }
    for (const key of credentialKeys) {
        assertEqual(
            settings[key],
            includeCredentials ? source[key] : DEFAULT_SETTINGS[key],
            `Imported credential ${key} differs.`
        );
    }
    assertEqual(settings.idDerivationVersion, includeCredentials ? 1 : 0, "The imported ID key version differs.");
    if (includeCredentials) {
        deepStrictEqual(
            settings.remoteConfigurations,
            source.remoteConfigurations,
            "The complete profile group differs."
        );
        assertEqual(settings.activeConfigurationId, source.activeConfigurationId, "The selected connection differs.");
        assertEqual(
            settings.P2P_ActiveRemoteConfigurationId,
            source.P2P_ActiveRemoteConfigurationId,
            "The selected P2P connection differs."
        );
    } else {
        // Legacy migration may create new credential-free profiles from the retained flat connection fields.
        for (const id of Object.keys(source.remoteConfigurations)) {
            assertEqual(id in settings.remoteConfigurations, false, "An omitted source profile was imported.");
            assertEqual(settings.activeConfigurationId === id, false, "An omitted source selection was imported.");
            assertEqual(
                settings.P2P_ActiveRemoteConfigurationId === id,
                false,
                "An omitted P2P selection was imported."
            );
        }
        for (const profile of Object.values(settings.remoteConfigurations)) {
            assertEqual(profile.isEncrypted, false, "A migrated runtime profile was not decrypted.");
            ConnectionStringParser.parse(profile.uri);
            const uri = decodeURIComponent(profile.uri);
            for (const key of credentialKeys) {
                assertEqual(uri.includes(source[key]), false, `An omitted ${key} appeared in a migrated profile.`);
            }
        }
    }
}

function assertProtectedPersistence(persisted: Record<string, unknown>, includeCredentials: boolean) {
    for (const key of protectedConnectionKeys) {
        assertEqual(persisted[key], "", `Imported plaintext ${key} was persisted.`);
    }
    if (typeof persisted.encryptedCouchDBConnection !== "string" || !persisted.encryptedCouchDBConnection) {
        throw new Error("The imported connection settings were not encrypted locally.");
    }
    if (includeCredentials) {
        for (const key of ["encryptedPassphrase", "encryptedIdDerivationKey"]) {
            if (typeof persisted[key] !== "string" || !persisted[key]) throw new Error(`${key} was not persisted.`);
        }
        assertEqual(persisted.passphrase, "", "The imported E2EE passphrase was persisted in plain text.");
        assertEqual(persisted.idDerivationKey, "", "The imported ID key was persisted in plain text.");
    }
    const profiles = persisted.remoteConfigurations as ObsidianLiveSyncSettings["remoteConfigurations"];
    for (const profile of Object.values(profiles)) {
        assertEqual(profile.isEncrypted, true, "An imported connection profile was persisted in plain text.");
    }
}

async function importThroughUI(session: ObsidianLiveSyncSession, settingPath: string, label: string) {
    const opened = await session.evaluate<boolean>(
        [
            "(async()=>{",
            `const file=app.vault.getAbstractFileByPath(${JSON.stringify(settingPath)});`,
            "if(!file) throw new Error('The copied Markdown file is unavailable');",
            "await app.workspace.getLeaf(false).openFile(file,{state:{mode:'source'}});",
            "return JSON.stringify(app.commands.executeCommandById('obsidian-livesync:livesync-import-config'));",
            "})()",
        ].join("")
    );
    assertEqual(opened, true, "The real Markdown import command was unavailable.");
    await withObsidianPage(session.remoteDebuggingPort, async (page) => {
        if (process.platform === "win32") await waitForObsidianPageVault(page, session.vaultPath);
        const notice = page.locator(".notice").filter({ hasText: `設定 Markdown「${settingPath}」` });
        await notice
            .locator("a")
            .filter({ hasText: /^こちら$/u })
            .click({ timeout: uiTimeoutMs });
        const dialogue = await waitForVisibleObsidianDialogue(page, "設定を適用する準備ができました。", uiTimeoutMs);
        await dialogue.screenshot({ path: join(diagnosticsDirectory, `setting-markdown-${label}-import.png`) });
        await dialogue.getByRole("button", { name: "設定を適用", exact: true }).click({ timeout: uiTimeoutMs });
        await dialogue.waitFor({ state: "hidden", timeout: uiTimeoutMs });
    });
}

async function main() {
    const startedAt = Date.now();
    const binary = requireObsidianBinary();
    const cli = discoverObsidianCli(
        process.platform === "win32" ? { OBSIDIAN_CLI: join(dirname(binary), "Obsidian.com") } : process.env
    );
    if (!cli.binary) throw new Error(`Could not find obsidian-cli. Checked paths: ${cli.checked.join(", ")}`);
    if (process.platform === "win32" && cli.binary !== join(dirname(binary), "Obsidian.com")) {
        throw new Error("Expected the official Obsidian.com beside Obsidian.exe");
    }
    await mkdir(diagnosticsDirectory, { recursive: true });
    const sourceVault = await createTemporaryVault("livesync-markdown-source-");
    const receivers: Awaited<ReturnType<typeof createTemporaryVault>>[] = [];
    let session: ObsidianLiveSyncSession | undefined;
    const results: Record<string, unknown>[] = [];
    const sourceSettings: ObsidianLiveSyncSettings = {
        ...structuredClone(DEFAULT_SETTINGS),
        ...ordinarySettings,
        remoteType: REMOTE_COUCHDB,
        configPassphraseStore: "LOCALSTORAGE",
        couchDB_URI: "https://couchdb.synthetic.invalid",
        couchDB_DBNAME: "synthetic-vault",
        couchDB_USER: "synthetic-couch-user",
        couchDB_PASSWORD: "synthetic-couch-password",
        couchDB_CustomHeaders: "X-Synthetic-Couch: synthetic-couch-header",
        useJWT: true,
        jwtAlgorithm: "HS256",
        jwtKey: "synthetic-jwt-key",
        jwtKid: "synthetic-jwt-kid",
        jwtSub: "synthetic-jwt-sub",
        endpoint: "https://storage.synthetic.invalid",
        bucket: "synthetic-bucket",
        region: "auto",
        accessKey: "synthetic-access-key",
        secretKey: "synthetic-secret-key",
        bucketCustomHeaders: "X-Synthetic-Bucket: synthetic-bucket-header",
        encrypt: true,
        passphrase: "synthetic-vault-passphrase",
        idDerivationVersion: 1,
        idDerivationKey: await deriveIdKey("synthetic-markdown-roundtrip-independent-id-key"),
        P2P_roomID: "synthetic-peer-room",
        P2P_passphrase: "synthetic-peer-passphrase",
        P2P_relays: "wss://relay.synthetic.invalid",
        isConfigured: false,
        liveSync: false,
        syncOnSave: false,
        syncOnStart: false,
        periodicReplication: false,
        syncOnFileOpen: false,
        syncOnEditorSave: false,
        P2P_Enabled: false,
        P2P_AutoStart: false,
    };
    sourceSettings.remoteConfigurations = Object.fromEntries(
        [
            { id: "synthetic-couchdb", name: "Synthetic CouchDB", type: "couchdb" as const },
            { id: "synthetic-storage", name: "Synthetic Object Storage", type: "s3" as const },
            { id: "synthetic-peer", name: "Synthetic P2P", type: "p2p" as const },
        ].map(({ id, name, type }) => [
            id,
            { id, name, uri: ConnectionStringParser.serialize({ type, settings: sourceSettings }), isEncrypted: false },
        ])
    );
    sourceSettings.activeConfigurationId = "synthetic-couchdb";
    sourceSettings.P2P_ActiveRemoteConfigurationId = "synthetic-peer";

    try {
        session = await startSession({
            binary,
            cliBinary: cli.binary,
            vault: sourceVault,
            pluginData: { configPassphraseStore: "LOCALSTORAGE" },
            localStorageEntries: { "ls-setting-passphrase": sourcePassphrase },
        });
        const exports: { includeCredentials: boolean; settingPath: string; label: string; sha256: string }[] = [];
        for (const includeCredentials of [true, false]) {
            const label = includeCredentials ? "with-credentials" : "without-credentials";
            const settingPath = `LiveSync/settings-${label}.md`;
            const configured = {
                ...sourceSettings,
                settingSyncFile: settingPath,
                writeCredentialsForSettingSync: includeCredentials,
            };
            // Obsidian.com drops long arguments. Keep the synthetic data outside the Vault.
            let settingsExpression = JSON.stringify(configured);
            if (process.platform === "win32") {
                const file = join(sourceVault.statePath, `${label}.json`);
                await writeFile(file, settingsExpression, { flag: "wx" });
                settingsExpression = `JSON.parse(require('fs').readFileSync(${JSON.stringify(file.split("\\").join("/"))},'utf8'))`;
            }
            const exported = await session.evaluate<boolean>(
                "(async()=>{const core=app.plugins.plugins['obsidian-livesync'].core;" +
                    `await core.services.setting.applyExternalSettings(${settingsExpression},false);` +
                    "return JSON.stringify(app.commands.executeCommandById('obsidian-livesync:livesync-export-config'));})()"
            );
            assertEqual(exported, true, "The real Markdown export command was unavailable.");
            const content = await waitFor(
                "the real Markdown export",
                () => readFile(join(sourceVault.path, settingPath), "utf8"),
                (value) => value.includes(`writeCredentialsForSettingSync: ${includeCredentials}`)
            );
            const body = content.match(/````yaml:livesync-setting\n([\s\S]*?)````/)?.[1];
            if (!body) throw new Error("The real export did not contain a settings code block.");
            const parsed = parse(body) as Record<string, unknown>;
            for (const key of ["encryptedCouchDBConnection", "encryptedPassphrase", "encryptedIdDerivationKey"]) {
                assertEqual(key in parsed, false, `Local ciphertext ${key} appeared in Markdown.`);
            }
            for (const key of [
                ...credentialKeys,
                "remoteConfigurations",
                "activeConfigurationId",
                "P2P_ActiveRemoteConfigurationId",
            ]) {
                assertEqual(key in parsed, includeCredentials, `Export presence differs for ${key}.`);
            }
            for (const secret of [
                sourcePassphrase,
                receiverPassphrase,
                ...credentialKeys.map((key) => sourceSettings[key]),
            ]) {
                if (!includeCredentials || secret === sourcePassphrase || secret === receiverPassphrase) {
                    assertEqual(content.includes(secret), false, "An omitted secret appeared in the real export.");
                }
            }
            await copyFile(
                join(sourceVault.path, settingPath),
                join(diagnosticsDirectory, `setting-markdown-${label}.md`)
            );
            exports.push({
                includeCredentials,
                settingPath,
                label,
                sha256: createHash("sha256").update(content).digest("hex"),
            });
            console.log(`Generated actual Markdown ${label}.`);
        }
        await session.app.stop();
        session = undefined;

        for (const { includeCredentials, settingPath, label, sha256 } of exports) {
            const caseStartedAt = Date.now();
            const receiver = await createTemporaryVault(`livesync-markdown-${label}-receiver-`);
            receivers.push(receiver);
            await mkdir(join(receiver.path, "LiveSync"), { recursive: true });
            await copyFile(join(sourceVault.path, settingPath), join(receiver.path, settingPath));
            assertEqual(
                createHash("sha256")
                    .update(await readFile(join(receiver.path, settingPath), "utf8"))
                    .digest("hex"),
                sha256,
                "The receiving Markdown differs from the generated original."
            );
            session = await startSession({
                binary,
                cliBinary: cli.binary,
                vault: receiver,
                // This device-local protection key is independent of the empty plug-in settings and the source key.
                localStorageEntries: { "ls-setting-passphrase": receiverPassphrase },
            });
            assertEmptyReceiver(await readCurrentSettings(session));
            await importThroughUI(session, settingPath, label);
            const persisted = await waitFor(
                "the applied settings on disk",
                () => readPersistedSettings(receiver.path),
                (value) => value.showVerboseLog === true && value.settingSyncFile === settingPath
            );
            assertProtectedPersistence(persisted, includeCredentials);
            assertImportedSettings(await readCurrentSettings(session), sourceSettings, includeCredentials, settingPath);
            await session.app.stop();
            session = undefined;
            // Keep the actual Vault and profile; do not seed settings or localStorage on restart.
            session = await startSession({ binary, cliBinary: cli.binary, vault: receiver });
            assertImportedSettings(await readCurrentSettings(session), sourceSettings, includeCredentials, settingPath);
            assertProtectedPersistence(await readPersistedSettings(receiver.path), includeCredentials);
            await session.app.stop();
            session = undefined;
            results.push({
                includeCredentials,
                sha256,
                emptyReceiverVerified: true,
                uiImportVerified: true,
                encryptedPersistenceVerified: true,
                sameVaultRestartVerified: true,
                elapsedMs: Date.now() - caseStartedAt,
            });
            console.log(`Imported ${label} into empty settings, then verified encrypted persistence and restart.`);
        }
        const reportPath = join(diagnosticsDirectory, "setting-markdown-roundtrip.json");
        await writeFile(
            reportPath,
            JSON.stringify(
                {
                    pluginSHA256: createHash("sha256")
                        .update(await readFile("main.js", "utf8"))
                        .digest("hex"),
                    elapsedMs: Date.now() - startedAt,
                    results,
                },
                null,
                2
            ) + "\n"
        );
        console.log(`Markdown round-trip report: ${reportPath}`);
    } finally {
        if (session) await session.app.stop();
        for (const receiver of receivers) await receiver.dispose();
        await sourceVault.dispose();
    }
}

main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.stack : error);
    process.exitCode = 1;
});
