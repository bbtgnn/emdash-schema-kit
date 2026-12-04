import type { SeedExtras, SnapshotDocument } from "@bbtgnn/emdash-schema-kit-core";
import type { ApprovedImpactInput } from "./confirm-destructive.js";
import {
	createGenerateSession,
	type GenerateResult,
	type GenerateSessionOptions,
} from "./generate-session.js";
import type { GenerateHints } from "./hints.js";

export type {
	GeneratePending,
	GeneratePendingDestructive,
	GenerateResult,
} from "./generate-session.js";
export { createGenerateSession } from "./generate-session.js";

/** CLI edge options for {@link runGenerate}: target + session options before GenerateSession. */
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
	/** Create or rewrite a single WIP migration (`wip: true`). */
	wip?: boolean;
	/** Test / fixture hook: skip definitions import */
	targetSnapshot?: SnapshotDocument;
	seedExtras?: SeedExtras;
	now?: () => Date;
};

/**
 * Facade: validate target → GenerateSession.
 * Argv / definitions loading stay in `bin`; sequencing lives in the session.
 */
export async function runGenerate(options: RunGenerateOptions = {}): Promise<GenerateResult> {
	if (!options.targetSnapshot) {
		return {
			ok: false,
			status: "blocked",
			messages: [
				"No target schema: add schema/index.ts definitions export or pass targetSnapshot (tests/fixtures).",
			],
		};
	}

	const sessionOptions: GenerateSessionOptions = {
		root: options.root ?? process.cwd(),
		...(options.name !== undefined ? { name: options.name } : {}),
		...(options.hints !== undefined ? { hints: options.hints } : {}),
		...(options.yesDestructive !== undefined ? { yesDestructive: options.yesDestructive } : {}),
		...(options.approvedImpact !== undefined ? { approvedImpact: options.approvedImpact } : {}),
		...(options.confirmedBy !== undefined ? { confirmedBy: options.confirmedBy } : {}),
		...(options.confirmedAt !== undefined ? { confirmedAt: options.confirmedAt } : {}),
		...(options.backfillCopy !== undefined ? { backfillCopy: options.backfillCopy } : {}),
		...(options.backfillSet !== undefined ? { backfillSet: options.backfillSet } : {}),
		...(options.backfillMigrateBlocks !== undefined
			? { backfillMigrateBlocks: options.backfillMigrateBlocks }
			: {}),
		...(options.replaceField !== undefined ? { replaceField: options.replaceField } : {}),
		...(options.wip !== undefined ? { wip: options.wip } : {}),
	};

	const session = createGenerateSession({
		options: sessionOptions,
		hooks: {
			...(options.now !== undefined ? { now: options.now } : {}),
			...(options.seedExtras !== undefined ? { seedExtras: options.seedExtras } : {}),
		},
	});
	return session.generate(options.targetSnapshot);
}
