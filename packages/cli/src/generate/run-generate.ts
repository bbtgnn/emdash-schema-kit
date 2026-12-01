import { mkdir } from "node:fs/promises";
import {
	type BackfillStep,
	buildMigration,
	type DataPrecondition,
	type DeferredContractNote,
	type DeferredMigrateBlocksNote,
	emitSeed,
	emptySnapshot,
	GUIDANCE,
	type MigrationOp,
	planMigration,
	type RenameHints,
	renameCandidateGuidance,
	type SeedExtras,
	type SnapshotDocument,
	schemasEqual,
} from "@bbtgnn/emdash-schema-kit-core";
import { findExpandPrerequisitesForDeletes } from "../apply/expand-prereq.js";
import { isNeedsDataBacked } from "../backfill/needs-data-backed.js";
import { resolvePaths } from "../fs/paths.js";
import {
	listMigrationIds,
	pathExists,
	readMigration,
	readSeedExtras,
	readSnapshot,
	writeMigration,
	writeSeed,
	writeSnapshot,
} from "../fs/read-write.js";
import {
	derivePreconditionsForNeedsData,
	mergeBackfillSteps,
	parseBackfillCopyFlag,
	parseBackfillMigrateBlocksFlag,
	parseBackfillSetFlag,
} from "./backfill-flags.js";
import {
	type ApprovedImpactInput,
	validateDestructiveConfirmation,
} from "./confirm-destructive.js";
import { type GenerateHints, parseHints } from "./hints.js";
import { rewriteNeedsDataFlips } from "./rewrite-needs-data.js";

export type GenerateResult =
	| {
			ok: true;
			status: "noop" | "written";
			migrationId?: string;
			message?: string;
			deferredMigrateBlocks?: DeferredMigrateBlocksNote[];
	  }
	| { ok: false; status: "blocked"; messages: string[] };

export type RunGenerateOptions = {
	root?: string;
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
	/** Test / fixture hook: skip definitions import */
	targetSnapshot?: SnapshotDocument;
	seedExtras?: SeedExtras;
	now?: () => Date;
};

function snapshotBody(snapshot: SnapshotDocument) {
	const { checksum: _c, format: _f, formatVersion: _v, ...body } = snapshot;
	return body;
}

function snapshotsEquivalent(from: SnapshotDocument, to: SnapshotDocument): boolean {
	if (from.checksum === to.checksum) return true;
	return schemasEqual(snapshotBody(from), snapshotBody(to));
}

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

function collectBlockMessages(
	plan: ReturnType<typeof planMigration>,
	needsDataRewritable: boolean,
): string[] {
	const messages: string[] = [];
	if (plan.unsupported.length > 0) {
		for (const u of plan.unsupported) {
			messages.push(u.guidance);
		}
	}
	if (plan.needsDataMigration.length > 0 && !needsDataRewritable) {
		for (const op of plan.needsDataMigration) {
			if (op.op === "updateField" && op.patch.required !== undefined) {
				messages.push(GUIDANCE.needsDataRequired);
			} else if (op.op === "updateField" && op.patch.unique !== undefined) {
				messages.push(GUIDANCE.needsDataUnique);
			} else if (op.op === "updateField" && op.patch.translatable === false) {
				messages.push(GUIDANCE.needsDataTranslatable);
			} else {
				messages.push(
					"Changes require a content backfill migration (M7) before generate can proceed.",
				);
			}
		}
	}
	if (plan.unresolvedRenames.length > 0) {
		messages.push(renameCandidateGuidance());
		for (const c of plan.unresolvedRenames) {
			if (c.kind === "field") {
				messages.push(
					`Rename candidate: collection ${c.collectionSlug} field ${c.deletedSlug} → ${c.createdSlug}`,
				);
			} else {
				messages.push(`Rename candidate: collection ${c.deletedSlug} → ${c.createdSlug}`);
			}
		}
	}
	return [...new Set(messages)];
}

function resolveDeclaredBackfills(
	options: RunGenerateOptions,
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

export async function runGenerate(options: RunGenerateOptions = {}): Promise<GenerateResult> {
	const root = options.root ?? process.cwd();
	const paths = resolvePaths(root);
	const from = (await readSnapshot(paths)) ?? emptySnapshot();

	if (!options.targetSnapshot) {
		return {
			ok: false,
			status: "blocked",
			messages: [
				"No target schema: add schema/index.ts definitions export or pass targetSnapshot (tests/fixtures).",
			],
		};
	}
	const to = options.targetSnapshot;

	let hints: GenerateHints | undefined;
	if (options.hints !== undefined) {
		hints =
			typeof options.hints === "string" ? await parseHints(options.hints, root) : options.hints;
	}

	const declared = resolveDeclaredBackfills(options, hints);
	if (declared.parseErrors.length > 0) {
		return { ok: false, status: "blocked", messages: declared.parseErrors };
	}

	const schemaUnchanged = snapshotsEquivalent(from, to);

	// Backfill-only migration: same snapshot checksum, copy/set steps (rename recipe).
	if (schemaUnchanged) {
		if (declared.backfills.length === 0) {
			return { ok: true, status: "noop", message: "No changes." };
		}

		const now = options.now?.() ?? new Date();
		const migrationName = options.name ?? "backfill";
		const id = await resolveMigrationId(paths, migrationName, now);
		const migration = buildMigration({
			id,
			from,
			to,
			ops: [],
			backfills: declared.backfills,
			...(declared.dataPreconditions.length > 0
				? { dataPreconditions: declared.dataPreconditions }
				: {}),
		});

		await mkdir(paths.migrationsDir, { recursive: true });
		await writeMigration(paths, id, migration);
		// Tip snapshot unchanged — still rewrite for consistency with seed path.
		await writeSnapshot(paths, to);
		const extras = options.seedExtras ?? (await readSeedExtras(paths));
		await writeSeed(paths, emitSeed(to, extras));

		return { ok: true, status: "written", migrationId: id };
	}

	const renameHints = renameHintsOnly(hints);
	const plan = planMigration(from, to, renameHints ? { hints: renameHints } : undefined);

	const candidatePres = derivePreconditionsForNeedsData(
		plan.needsDataMigration,
		declared.dataPreconditions,
	);
	const needsDataRewritable =
		plan.needsDataMigration.length > 0 &&
		isNeedsDataBacked({
			format: "emdash-schema-kit.migration",
			formatVersion: 1,
			id: "candidate",
			fromSnapshot: from.checksum,
			toSnapshot: to.checksum,
			destructive: false,
			ops: plan.ops,
			backfills: declared.backfills,
			dataPreconditions: candidatePres,
		});

	const blocked = collectBlockMessages(plan, needsDataRewritable);
	if (blocked.length > 0) {
		return { ok: false, status: "blocked", messages: blocked };
	}
	if (plan.ops.length === 0 && declared.backfills.length === 0) {
		return { ok: false, status: "blocked", messages: [GUIDANCE.emptyMigrationPlan] };
	}

	let ops: MigrationOp[] = plan.ops;
	let backfills = declared.backfills;
	let dataPreconditions: DataPrecondition[] =
		needsDataRewritable || declared.dataPreconditions.length > 0
			? derivePreconditionsForNeedsData(plan.ops, declared.dataPreconditions)
			: declared.dataPreconditions;
	let deferredContract: DeferredContractNote[] = [...plan.deferredContract];
	const deferredMigrateBlocks: DeferredMigrateBlocksNote[] = [...plan.deferredMigrateBlocks];
	let tipSnapshot = to;

	if (needsDataRewritable) {
		const rewritten = rewriteNeedsDataFlips({
			from,
			to,
			ops: plan.ops,
			backfills,
			dataPreconditions,
			...(hints?.replacements !== undefined ? { replacements: hints.replacements } : {}),
			...(options.replaceField !== undefined ? { replaceField: options.replaceField } : {}),
		});
		ops = rewritten.ops;
		backfills = rewritten.backfills;
		dataPreconditions = rewritten.dataPreconditions;
		deferredContract = [...deferredContract, ...rewritten.deferredContract];
		tipSnapshot = rewritten.tipSnapshot;

		if (ops.some((o) => o.class === "needs-data-migration")) {
			return {
				ok: false,
				status: "blocked",
				messages: [
					"needs-data-migration ops remained after expand rewrite; refuse in-place flips.",
				],
			};
		}
	}

	let approvedImpact: ApprovedImpactInput[] | undefined;
	if (options.approvedImpact !== undefined) {
		if (typeof options.approvedImpact === "string") {
			const { parseApprovedImpact } = await import("./parse-approved-impact.js");
			approvedImpact = await parseApprovedImpact(options.approvedImpact, root);
		} else {
			approvedImpact = options.approvedImpact;
		}
	}

	const destructiveConfirm = validateDestructiveConfirmation(ops, {
		yesDestructive: options.yesDestructive === true,
		...(approvedImpact !== undefined ? { approvedImpact } : {}),
		...(options.confirmedBy !== undefined ? { confirmedBy: options.confirmedBy } : {}),
		...(options.confirmedAt !== undefined ? { confirmedAt: options.confirmedAt } : {}),
	});
	if (!destructiveConfirm.ok) {
		return { ok: false, status: "blocked", messages: [destructiveConfirm.error] };
	}

	const now = options.now?.() ?? new Date();
	const migrationName = options.name ?? "schema_change";
	const id = await resolveMigrationId(paths, migrationName, now);

	const earlierIds = await listMigrationIds(paths);
	const earlierMigrations = [];
	for (const earlierId of earlierIds) {
		earlierMigrations.push(await readMigration(paths, earlierId));
	}
	const expandsFrom = findExpandPrerequisitesForDeletes(ops, earlierMigrations);

	const migration = buildMigration({
		id,
		from,
		to: tipSnapshot,
		ops,
		...(destructiveConfirm.approval !== undefined ? { approval: destructiveConfirm.approval } : {}),
		...(deferredContract.length ? { deferredContract } : {}),
		...(deferredMigrateBlocks.length ? { deferredMigrateBlocks } : {}),
		...(expandsFrom.length > 0 ? { expandsFrom } : {}),
		...(backfills.length > 0 ? { backfills } : {}),
		...(dataPreconditions.length > 0 ? { dataPreconditions } : {}),
	});

	await mkdir(paths.migrationsDir, { recursive: true });
	await writeMigration(paths, id, migration);
	await writeSnapshot(paths, tipSnapshot);

	const extras = options.seedExtras ?? (await readSeedExtras(paths));
	await writeSeed(paths, emitSeed(tipSnapshot, extras));

	return {
		ok: true,
		status: "written",
		migrationId: id,
		...(deferredMigrateBlocks.length ? { deferredMigrateBlocks } : {}),
	};
}
