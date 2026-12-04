import type { SnapshotDocument } from "@bbtgnn/emdash-schema-kit-core";
import type { GeneratePending } from "../generate/migration-planner.js";
import type { GenerateResult } from "../generate/run-generate.js";
import type { MigrateResult } from "../migrate/run-migrate.js";

export const SCHEMA_KIT_STATUS_EVENT = "schema-kit:status" as const;

export type SchemaKitStatusPhase = "generate" | "migrate";

export type SchemaKitStatus =
	| "noop"
	| "written"
	| "blocked"
	| "error"
	| "applied"
	| "failed"
	| "skipped"
	| "baselined";

export type SchemaKitStatusReason = "destructive" | "blocked" | "enableMigrate" | "threw";

export type SchemaKitStatusEvent = {
	type: typeof SCHEMA_KIT_STATUS_EVENT;
	phase: SchemaKitStatusPhase;
	status: SchemaKitStatus;
	message?: string;
	migrationId?: string;
	appliedMigrationIds?: string[];
	reason?: SchemaKitStatusReason;
	pending?: GeneratePending;
};

export type WipDevLogger = {
	info: (msg: string) => void;
	warn: (msg: string) => void;
	error: (msg: string) => void;
};

export type WipDevGenerate = (input: {
	root: string;
	wip: true;
	targetSnapshot: SnapshotDocument;
}) => Promise<GenerateResult>;

export type WipDevMigrate = (input: {
	environment: string;
	root: string;
}) => Promise<MigrateResult>;

export type WipDevLoopOptions = {
	root: string;
	env?: string;
	enableMigrate?: boolean;
	debounceMs?: number;
	loadTarget: () => Promise<SnapshotDocument>;
	generate: WipDevGenerate;
	migrate: WipDevMigrate;
	logger: WipDevLogger;
	/** Structured status for overlays / HMR; logger remains authoritative for the terminal. */
	onStatus?: (event: SchemaKitStatusEvent) => void;
	/** Test hook: injectable clock (ms). */
	now?: () => number;
	/** Test hook: injectable timers. */
	setTimeoutFn?: typeof setTimeout;
	clearTimeoutFn?: typeof clearTimeout;
};

export type WipDevLoop = {
	/** Schedule a debounced generate→migrate cycle (coalesces while in flight). */
	notify: () => void;
	/** Wait for debounce + in-flight work (tests). */
	flush: () => Promise<void>;
	/** Cancel pending debounce; does not abort in-flight work. */
	dispose: () => void;
};

const LOG_PREFIX = "[schema-kit]";

const DESTRUCTIVE_HINT = /yes-destructive|approved-impact|Destructive changes detected/i;

/**
 * Debounced, single-flight WIP generate → conditional migrate loop.
 * Destructive / hint inputs are the caller's concern (e.g. overlay files in schemaKitDev).
 * Migrate runs only on all-safe `written`.
 */
export function createWipDevLoop(options: WipDevLoopOptions): WipDevLoop {
	const root = options.root;
	const env = options.env ?? "local";
	const enableMigrate = options.enableMigrate !== false;
	const debounceMs = options.debounceMs ?? 300;
	const now = options.now ?? Date.now;
	const setTimeoutFn = options.setTimeoutFn ?? setTimeout;
	const clearTimeoutFn = options.clearTimeoutFn ?? clearTimeout;
	const { loadTarget, generate, migrate, logger, onStatus } = options;

	let debounceTimer: ReturnType<typeof setTimeout> | undefined;
	let inFlight: Promise<void> | undefined;
	let trailing = false;
	let disposed = false;

	function emitStatus(event: Omit<SchemaKitStatusEvent, "type">): void {
		onStatus?.({ type: SCHEMA_KIT_STATUS_EVENT, ...event });
	}

	function clearDebounce(): void {
		if (debounceTimer !== undefined) {
			clearTimeoutFn(debounceTimer);
			debounceTimer = undefined;
		}
	}

	async function runOnce(): Promise<void> {
		try {
			const targetSnapshot = await loadTarget();
			const result = await generate({ root, wip: true, targetSnapshot });

			if (result.ok && result.status === "written") {
				const id = result.migrationId ? ` (${result.migrationId})` : "";
				logger.info(`${LOG_PREFIX} WIP generate written${id}`);
				emitStatus({
					phase: "generate",
					status: "written",
					...(result.migrationId !== undefined ? { migrationId: result.migrationId } : {}),
				});
				if (!enableMigrate) {
					logger.info(`${LOG_PREFIX} migrate skipped (enableMigrate: false)`);
					emitStatus({
						phase: "migrate",
						status: "skipped",
						reason: "enableMigrate",
						message: "enableMigrate: false",
					});
					return;
				}
				try {
					const migrateResult = await migrate({ environment: env, root });
					if (migrateResult.ok) {
						const applied =
							migrateResult.appliedMigrationIds.length > 0
								? ` applied: ${migrateResult.appliedMigrationIds.join(", ")}`
								: " (noop)";
						logger.info(`${LOG_PREFIX} migrate ${migrateResult.status}${applied}`);
						for (const msg of migrateResult.messages) {
							logger.info(`${LOG_PREFIX} ${msg}`);
						}
						emitStatus({
							phase: "migrate",
							status: migrateResult.status,
							appliedMigrationIds: migrateResult.appliedMigrationIds,
						});
					} else {
						logger.warn(
							`${LOG_PREFIX} migrate failed (${migrateResult.code}): ${migrateResult.message}`,
						);
						for (const msg of migrateResult.messages) {
							logger.warn(`${LOG_PREFIX} ${msg}`);
						}
						emitStatus({
							phase: "migrate",
							status: "failed",
							message: `${migrateResult.code}: ${migrateResult.message}`,
						});
					}
				} catch (err) {
					const message = err instanceof Error ? err.message : String(err);
					logger.warn(`${LOG_PREFIX} migrate threw: ${message}`);
					emitStatus({
						phase: "migrate",
						status: "failed",
						reason: "threw",
						message,
					});
				}
				return;
			}

			if (result.ok && result.status === "noop") {
				logger.info(
					`${LOG_PREFIX} WIP generate noop${result.message ? `: ${result.message}` : ""}`,
				);
				emitStatus({
					phase: "generate",
					status: "noop",
					...(result.message !== undefined ? { message: result.message } : {}),
				});
				return;
			}

			if (!result.ok) {
				const joined = result.messages.join("\n");
				const destructive = DESTRUCTIVE_HINT.test(joined);
				if (destructive) {
					logger.warn(
						`${LOG_PREFIX} Destructive schema change blocked — migrate skipped. ` +
							`Confirm with \`schema-kit generate --wip --yes-destructive --approved-impact …\` ` +
							`then \`schema-kit migrate --env ${env}\`, or finalize when ready.`,
					);
				} else {
					logger.warn(`${LOG_PREFIX} WIP generate blocked — migrate skipped`);
				}
				for (const msg of result.messages) {
					logger.warn(`${LOG_PREFIX} ${msg}`);
				}
				emitStatus({
					phase: "generate",
					status: "blocked",
					reason: destructive ? "destructive" : "blocked",
					...(result.messages[0] !== undefined ? { message: result.messages[0] } : {}),
					...(result.pending !== undefined ? { pending: result.pending } : {}),
				});
			}
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			logger.error(`${LOG_PREFIX} WIP loop error: ${message}`);
			emitStatus({
				phase: "generate",
				status: "error",
				reason: "threw",
				message,
			});
		}
	}

	function kick(): void {
		if (disposed) return;
		if (inFlight) {
			trailing = true;
			return;
		}
		inFlight = runOnce().finally(() => {
			inFlight = undefined;
			if (disposed) return;
			if (trailing) {
				trailing = false;
				kick();
			}
		});
	}

	function notify(): void {
		if (disposed) return;
		clearDebounce();
		// Zero debounce: schedule on the next kick path immediately (still single-flight).
		if (debounceMs <= 0) {
			kick();
			return;
		}
		debounceTimer = setTimeoutFn(() => {
			debounceTimer = undefined;
			kick();
		}, debounceMs);
		void now();
	}

	async function flush(): Promise<void> {
		const hadPendingDebounce = debounceTimer !== undefined;
		clearDebounce();
		// Only kick for a pending debounce; debounceMs:0 notify already kicked.
		if (!disposed && hadPendingDebounce) {
			kick();
		}
		while (inFlight) {
			await inFlight;
		}
	}

	function dispose(): void {
		disposed = true;
		clearDebounce();
		trailing = false;
	}

	return { notify, flush, dispose };
}
