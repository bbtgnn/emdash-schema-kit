import { rm } from "node:fs/promises";
import { join } from "node:path";
import {
	applyOpsToSnapshot,
	type BackfillStep,
	type DataPrecondition,
	type DeferredMigrateBlocksNote,
	emitSeed,
	emptySnapshot,
	type MigrationDocument,
	type RenameHints,
	type SeedExtras,
	type SnapshotDocument,
	snapshotsEquivalent,
} from "@bbtgnn/emdash-schema-kit-core";
import type { SchemaKitPaths } from "../fs/paths.js";
import { resolvePaths } from "../fs/paths.js";
import {
	listMigrationIds,
	pathExists,
	readMigration,
	readSeedExtras,
	readSnapshot,
	writeSeed,
	writeSnapshot,
} from "../fs/read-write.js";
import {
	mergeBackfillSteps,
	parseBackfillCopyFlag,
	parseBackfillMigrateBlocksFlag,
	parseBackfillSetFlag,
} from "./backfill-flags.js";
import type { ApprovedImpactInput } from "./confirm-destructive.js";
import { type GenerateHints, parseHints } from "./hints.js";
import { type GeneratePending, planMigrationGenerate } from "./migration-planner.js";
import { writeMigrationArtifacts } from "./migration-writer.js";

const WIP_PRESENT_PLAIN_GENERATE =
	"A WIP migration already exists; run `schema-kit generate --wip` to rewrite it, or `schema-kit finalize` before a normal generate.";
const MULTIPLE_WIP =
	"Multiple WIP migrations found; keep at most one. Finalize or remove extras before generating.";
const WIP_CLEARED_NOOP = "Cleared obsolete WIP; tip matches target.";

export type GenerateResult =
	| {
			ok: true;
			status: "noop" | "written";
			migrationId?: string;
			message?: string;
			deferredMigrateBlocks?: DeferredMigrateBlocksNote[];
	  }
	| { ok: false; status: "blocked"; messages: string[]; pending?: GeneratePending };

export type { GeneratePending, GeneratePendingDestructive } from "./migration-planner.js";

/**
 * Session options for {@link GenerateSession}. Production callers (`runGenerate`) supply these.
 * Flag/hint values may still be raw CLI strings; parsing stays behind the session.
 */
export type GenerateSessionOptions = {
	root: string;
	name?: string;
	hints?: GenerateHints | string;
	yesDestructive?: boolean;
	approvedImpact?: ApprovedImpactInput[] | string;
	confirmedBy?: string;
	confirmedAt?: string;
	/** Repeatable `--backfill-copy <coll>:<from>:<to>` values. */
	backfillCopy?: string[];
	/** Repeatable `--backfill-set <coll>:<field>=<json>` values. */
	backfillSet?: string[];
	/** Repeatable `--backfill-migrate-blocks <coll>[:blockTypeSlug]` values. */
	backfillMigrateBlocks?: string[];
	/** Repeatable `--replace-field <coll>:<old>:<new>` for needs-data expand rewrite. */
	replaceField?: string[];
	/** Create or rewrite a single WIP migration (`wip: true`). */
	wip?: boolean;
};

/**
 * Internal test/clock hooks for {@link GenerateSession}. Not part of the production interface.
 * FS stays local-substitutable via temp roots — no ports.
 */
export type GenerateSessionHooks = {
	now?: () => Date;
	seedExtras?: SeedExtras;
};

/** Deep generate module: one `generate` entry over flag/id/earlier/plan/write sequencing. */
export type GenerateSession = {
	generate(target: SnapshotDocument): Promise<GenerateResult>;
};

export type CreateGenerateSessionInput = {
	options: GenerateSessionOptions;
	hooks?: GenerateSessionHooks;
};

function formatUtcMigrationStamp(d: Date): string {
	const pad = (n: number) => String(n).padStart(2, "0");
	return (
		`${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}` +
		`${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`
	);
}

async function resolveMigrationId(
	paths: ReturnType<typeof resolvePaths>,
	base: string,
	now: Date,
): Promise<string> {
	const stamp = formatUtcMigrationStamp(now);
	let id = `${stamp}_${base}`;
	let suffix = 0;
	while (await pathExists(`${paths.migrationsDir}/${id}`)) {
		suffix += 1;
		id = `${stamp}_${base}_${suffix}`;
	}
	return id;
}

function renameHintsOnly(hints: GenerateHints | undefined): RenameHints | undefined {
	if (!hints) return undefined;
	const out: RenameHints = {};
	if (hints.fields) out.fields = hints.fields;
	if (hints.collections) out.collections = hints.collections;
	return out.fields || out.collections ? out : undefined;
}

function resolveDeclaredBackfills(
	options: GenerateSessionOptions,
	hints?: GenerateHints,
): {
	backfills: BackfillStep[];
	dataPreconditions: DataPrecondition[];
	parseErrors: string[];
} {
	const parseErrors: string[] = [];
	const fromFlags: BackfillStep[] = [];
	for (const raw of options.backfillCopy ?? []) {
		try {
			fromFlags.push(parseBackfillCopyFlag(raw));
		} catch (err) {
			parseErrors.push(err instanceof Error ? err.message : String(err));
		}
	}
	for (const raw of options.backfillSet ?? []) {
		try {
			fromFlags.push(parseBackfillSetFlag(raw));
		} catch (err) {
			parseErrors.push(err instanceof Error ? err.message : String(err));
		}
	}
	for (const raw of options.backfillMigrateBlocks ?? []) {
		try {
			fromFlags.push(parseBackfillMigrateBlocksFlag(raw));
		} catch (err) {
			parseErrors.push(err instanceof Error ? err.message : String(err));
		}
	}
	return {
		backfills: mergeBackfillSteps(fromFlags, hints?.backfills),
		dataPreconditions: hints?.dataPreconditions ?? [],
		parseErrors,
	};
}

function findWipMigrations(migrations: MigrationDocument[]): MigrationDocument[] {
	return migrations.filter((m) => m.wip === true);
}

/** Replay non-WIP migrations onto empty so WIP rewrite plans from last finalized tip. */
function snapshotAfterNonWip(migrations: MigrationDocument[]): SnapshotDocument {
	let current = emptySnapshot();
	for (const doc of migrations) {
		if (doc.wip === true) continue;
		current = applyOpsToSnapshot(current, doc.ops);
	}
	return current;
}

/** Drop WIP dir and restore tip/seed to the last finalized (non-WIP) snapshot. */
async function clearWipAndRestoreTip(input: {
	paths: SchemaKitPaths;
	wipId: string;
	restoredTip: SnapshotDocument;
	seedExtras: SeedExtras;
}): Promise<void> {
	await rm(join(input.paths.migrationsDir, input.wipId), { recursive: true, force: true });
	await writeSnapshot(input.paths, input.restoredTip);
	await writeSeed(input.paths, emitSeed(input.restoredTip, input.seedExtras));
}

async function generateWithSession(
	to: SnapshotDocument,
	options: GenerateSessionOptions,
	hooks: GenerateSessionHooks,
): Promise<GenerateResult> {
	const paths = resolvePaths(options.root);
	const tip = (await readSnapshot(paths)) ?? emptySnapshot();
	const wipMode = options.wip === true;

	const earlierIds = await listMigrationIds(paths);
	const allMigrations: MigrationDocument[] = [];
	for (const earlierId of earlierIds) {
		allMigrations.push(await readMigration(paths, earlierId));
	}
	const wipMigrations = findWipMigrations(allMigrations);

	if (wipMigrations.length > 1) {
		return { ok: false, status: "blocked", messages: [MULTIPLE_WIP] };
	}
	if (!wipMode && wipMigrations.length === 1) {
		return { ok: false, status: "blocked", messages: [WIP_PRESENT_PLAIN_GENERATE] };
	}

	const existingWip = wipMigrations[0];
	// First WIP create uses tip (= last finalized / seeded snapshot). On rewrite, tip may
	// already equal the WIP toSnapshot, so plan from replaying non-WIP migrations instead.
	const from = wipMode && existingWip ? snapshotAfterNonWip(allMigrations) : tip;

	let hints: GenerateHints | undefined;
	if (options.hints !== undefined) {
		hints =
			typeof options.hints === "string"
				? await parseHints(options.hints, options.root)
				: options.hints;
	}

	const declared = resolveDeclaredBackfills(options, hints);
	if (declared.parseErrors.length > 0) {
		return { ok: false, status: "blocked", messages: declared.parseErrors };
	}

	let approvedImpact: ApprovedImpactInput[] | undefined;
	if (options.approvedImpact !== undefined) {
		if (typeof options.approvedImpact === "string") {
			const { parseApprovedImpact } = await import("./parse-approved-impact.js");
			approvedImpact = await parseApprovedImpact(options.approvedImpact, options.root);
		} else {
			approvedImpact = options.approvedImpact;
		}
	}

	const extras = hooks.seedExtras ?? (await readSeedExtras(paths));

	// Abandon path: defs match last finalized tip while a WIP (and often advanced tip) remains.
	// Clear WIP + restore tip/seed so plain generate is unblocked and finalize cannot promote stale ops.
	if (wipMode && existingWip && snapshotsEquivalent(from, to) && declared.backfills.length === 0) {
		await clearWipAndRestoreTip({
			paths,
			wipId: existingWip.id,
			restoredTip: from,
			seedExtras: extras,
		});
		return { ok: true, status: "noop", message: WIP_CLEARED_NOOP };
	}

	// No-drift vs committed tip (same as plain generate): avoid empty / no-op WIP writes.
	const tipUnchanged = snapshotsEquivalent(tip, to);
	if (tipUnchanged && declared.backfills.length === 0) {
		if (wipMode && existingWip) {
			await rm(join(paths.migrationsDir, existingWip.id), { recursive: true, force: true });
			return { ok: true, status: "noop", message: WIP_CLEARED_NOOP };
		}
		return { ok: true, status: "noop", message: "No changes." };
	}

	const schemaUnchanged = snapshotsEquivalent(from, to);
	const now = hooks.now?.() ?? new Date();
	let id: string;
	if (wipMode && existingWip) {
		id = existingWip.id;
	} else {
		const idBase = wipMode
			? (options.name ?? "wip")
			: (options.name ??
				(schemaUnchanged && declared.backfills.length > 0 ? "backfill" : "schema_change"));
		id = await resolveMigrationId(paths, idBase, now);
	}

	const earlierMigrations = allMigrations.filter((m) => m.id !== id);

	const renameHints = renameHintsOnly(hints);
	const plan = planMigrationGenerate({
		from,
		to,
		migrationId: id,
		backfills: declared.backfills,
		dataPreconditions: declared.dataPreconditions,
		...(renameHints !== undefined ? { renameHints } : {}),
		...(hints?.replacements !== undefined ? { replacements: hints.replacements } : {}),
		...(options.replaceField !== undefined ? { replaceField: options.replaceField } : {}),
		yesDestructive: options.yesDestructive === true,
		...(approvedImpact !== undefined ? { approvedImpact } : {}),
		...(options.confirmedBy !== undefined ? { confirmedBy: options.confirmedBy } : {}),
		...(options.confirmedAt !== undefined ? { confirmedAt: options.confirmedAt } : {}),
		earlierMigrations,
		...(wipMode ? { wip: true } : {}),
	});

	if (plan.status === "noop") {
		if (wipMode && existingWip) {
			await clearWipAndRestoreTip({
				paths,
				wipId: existingWip.id,
				restoredTip: from,
				seedExtras: extras,
			});
			return { ok: true, status: "noop", message: WIP_CLEARED_NOOP };
		}
		return { ok: true, status: "noop", message: plan.message };
	}
	if (plan.status === "blocked") {
		return {
			ok: false,
			status: "blocked",
			messages: plan.messages,
			...(plan.pending !== undefined ? { pending: plan.pending } : {}),
		};
	}

	await writeMigrationArtifacts({ paths, plan, seedExtras: extras });

	return {
		ok: true,
		status: "written",
		migrationId: plan.migration.id,
		...(plan.deferredMigrateBlocks?.length
			? { deferredMigrateBlocks: plan.deferredMigrateBlocks }
			: {}),
	};
}

/**
 * Deep generate module: MigrationPlanner + MigrationWriter, flag/id/earlier sequencing.
 * Callers learn `session.generate(target)` — not planner/writer/id injectables.
 */
export function createGenerateSession(input: CreateGenerateSessionInput): GenerateSession {
	const hooks = input.hooks ?? {};
	return {
		generate(target) {
			return generateWithSession(target, input.options, hooks);
		},
	};
}
