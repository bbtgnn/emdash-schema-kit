import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
	assertValidSchema,
	buildFromDefinitions,
	buildSnapshot,
	type SchemaDefinitions,
	type SnapshotDocument,
} from "@bbtgnn/emdash-schema-kit-core";
import type { Plugin, ViteDevServer } from "vite";
import { resolvePaths } from "../fs/paths.js";
import { runGenerate } from "../generate/run-generate.js";
import { runMigrate } from "../migrate/run-migrate.js";
import {
	type OverlayGenerateInputs,
	resolveOverlayGenerateInputs,
	SCHEMA_KIT_ANSWER_EVENT,
	type SchemaKitAnswerPayload,
	writeOverlayAnswers,
} from "./overlay-answers.js";
import {
	createWipDevLoop,
	SCHEMA_KIT_STATUS_EVENT,
	type WipDevLogger,
	type WipDevLoop,
} from "./wip-dev-loop.js";

export type SchemaKitDevOptions = {
	/** Kit root (defaults to Vite `config.root` / cwd). */
	root?: string;
	/** Migrate environment name (default `"local"`). */
	env?: string;
	/** Debounce window for schema file events (default 300). */
	debounceMs?: number;
	/**
	 * Extra globs/paths relative to kit root to watch (in addition to `schema/`).
	 * Absolute paths are also accepted.
	 */
	watch?: string[];
	/** When false, skip migrate even after all-safe WIP write (default true). */
	enableMigrate?: boolean;
};

const PLUGIN_NAME = "emdash-schema-kit-dev";

const STATUS_CHIP_CLIENT_VIRTUAL = "virtual:emdash-schema-kit/status-chip";

function statusChipClientFile(): string {
	return fileURLToPath(new URL("./status-chip-client.js", import.meta.url));
}

function toLogger(server: ViteDevServer): WipDevLogger {
	const viteLogger = server.config.logger;
	return {
		info: (msg) => viteLogger.info(msg),
		warn: (msg) => viteLogger.warn(msg),
		error: (msg) => viteLogger.error(msg),
	};
}

/** True for schema defs paths; false for migrations dir and snapshot.json. */
export function isWatchedSchemaPath(
	file: string,
	schemaDir: string,
	migrationsDir: string,
	snapshotPath: string,
): boolean {
	const normalized = resolve(file);
	const schemaRoot = resolve(schemaDir);
	const migrationsRoot = resolve(migrationsDir);
	const snapshot = resolve(snapshotPath);

	if (normalized === snapshot) return false;
	if (normalized === migrationsRoot || normalized.startsWith(migrationsRoot + sep)) return false;
	if (normalized === schemaRoot || normalized.startsWith(schemaRoot + sep)) return true;
	return false;
}

function matchesExtraWatch(file: string, root: string, watch: string[] | undefined): boolean {
	if (!watch?.length) return false;
	const abs = resolve(file);
	return watch.some((w) => {
		const watchAbs = resolve(w.startsWith("/") || /^[A-Za-z]:[\\/]/.test(w) ? w : join(root, w));
		return abs === watchAbs || abs.startsWith(watchAbs + sep);
	});
}

async function invalidateSsrEntry(server: ViteDevServer, defsEntry: string): Promise<void> {
	const resolved = await server.pluginContainer.resolveId(defsEntry);
	const id = resolved?.id ?? defsEntry;
	const mod = server.moduleGraph.getModuleById(id);
	if (mod) {
		server.moduleGraph.invalidateModule(mod);
	}
	// Also clear by file URL variants Vite may have registered.
	for (const graphMod of server.moduleGraph.urlToModuleMap.values()) {
		if (graphMod.file && resolve(graphMod.file) === resolve(defsEntry)) {
			server.moduleGraph.invalidateModule(graphMod);
		}
	}
}

async function loadTargetViaSsr(
	server: ViteDevServer,
	defsEntry: string,
): Promise<SnapshotDocument> {
	await invalidateSsrEntry(server, defsEntry);
	const mod = await server.ssrLoadModule(defsEntry);
	const defs =
		(mod as { default?: SchemaDefinitions; schema?: SchemaDefinitions }).default ??
		(mod as { schema?: SchemaDefinitions }).schema;
	if (!defs) {
		throw new Error(`Definitions module ${defsEntry} must export default or named schema`);
	}
	const built = buildFromDefinitions(defs);
	assertValidSchema(built.normalized);
	return buildSnapshot(built.normalized);
}

/**
 * Vite plugin: on schema def changes during `vite`/`astro` serve, rewrite WIP
 * via `runGenerate({ wip: true })` and auto-migrate only when the write is all-safe.
 *
 * Destructive / rename answers arrive on {@link SCHEMA_KIT_ANSWER_EVENT}, persist under
 * `.schema-kit/overlay/` for inspectability, then re-kick the loop with in-memory objects.
 * Soft-fails into the Vite logger.
 */
export function schemaKitDev(options: SchemaKitDevOptions = {}): Plugin {
	let loop: WipDevLoop | undefined;

	return {
		name: PLUGIN_NAME,
		apply: "serve",
		resolveId(id) {
			if (id === STATUS_CHIP_CLIENT_VIRTUAL) {
				return statusChipClientFile();
			}
		},
		transformIndexHtml() {
			return [
				{
					tag: "script",
					attrs: {
						type: "module",
						src: `/@id/${STATUS_CHIP_CLIENT_VIRTUAL}`,
					},
					injectTo: "body",
				},
			];
		},
		configureServer(server) {
			const root = resolve(options.root ?? server.config.root ?? process.cwd());
			const paths = resolvePaths(root);
			const defsEntry = join(paths.schemaDir, "index.ts");
			// Consume-once: answer WS avoids re-read; file-watch / retries use resolve.
			let pendingOverlay: OverlayGenerateInputs | undefined;

			const watchTargets = [
				paths.schemaDir,
				...(options.watch ?? []).map((p) =>
					p.startsWith("/") || /^[A-Za-z]:[\\/]/.test(p) ? p : join(root, p),
				),
			];
			for (const target of watchTargets) {
				server.watcher.add(target);
			}

			loop = createWipDevLoop({
				root,
				...(options.env !== undefined ? { env: options.env } : {}),
				...(options.debounceMs !== undefined ? { debounceMs: options.debounceMs } : {}),
				...(options.enableMigrate !== undefined ? { enableMigrate: options.enableMigrate } : {}),
				logger: toLogger(server),
				onStatus: (event) => {
					server.ws.send(SCHEMA_KIT_STATUS_EVENT, event);
				},
				loadTarget: () => loadTargetViaSsr(server, defsEntry),
				generate: async (input) => {
					const overlay = pendingOverlay ?? (await resolveOverlayGenerateInputs(input.root));
					pendingOverlay = undefined;
					return runGenerate({
						root: input.root,
						wip: true,
						targetSnapshot: input.targetSnapshot,
						...overlay,
					});
				},
				migrate: (input) =>
					runMigrate({
						environment: input.environment,
						root: input.root,
					}),
			});

			server.ws.on(SCHEMA_KIT_ANSWER_EVENT, async (data: SchemaKitAnswerPayload) => {
				try {
					const pending = await writeOverlayAnswers(root, data ?? {});
					pendingOverlay = pending;
					loop?.notify();
				} catch (err) {
					const message = err instanceof Error ? err.message : String(err);
					server.config.logger.error(`[schema-kit] failed to persist answer: ${message}`);
				}
			});

			const onFsEvent = (file: string) => {
				const inSchema = isWatchedSchemaPath(
					file,
					paths.schemaDir,
					paths.migrationsDir,
					paths.snapshotPath,
				);
				const extraHit = matchesExtraWatch(file, root, options.watch);
				if (!inSchema && !extraHit) return;
				loop?.notify();
			};

			server.watcher.on("change", onFsEvent);
			server.watcher.on("add", onFsEvent);

			server.httpServer?.once("close", () => {
				loop?.dispose();
				loop = undefined;
			});
		},
	};
}

/** Alias matching AC naming (`schemaKitVite`). */
export const schemaKitVite = schemaKitDev;
