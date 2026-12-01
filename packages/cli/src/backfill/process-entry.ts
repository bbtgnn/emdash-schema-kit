import type { BackfillStep } from "@bbtgnn/emdash-schema-kit-core";
import type { ContentEntry } from "../content/get-content.js";
import { type ContentHttpError, isContentHttpError } from "../content/http-error.js";
import { generateIdempotencyKey } from "../idempotency/generate-key.js";
import { applyTransform } from "./transforms.js";
import type {
	BackfillCtx,
	BackfillReport,
	ContentPatch,
	CustomMapEntryModule,
	CustomRunModule,
} from "./types.js";

const DEFAULT_MAX_RETRIES = 5;

export function emptyReport(stepId: string): BackfillReport {
	return {
		stepId,
		visited: 0,
		updated: 0,
		published: 0,
		skippedNoop: 0,
		preservedDrafts: [],
		conflictsRetried: 0,
		errors: [],
	};
}

export function isMapEntryModule(
	mod: CustomMapEntryModule | CustomRunModule,
): mod is CustomMapEntryModule {
	return typeof (mod as CustomMapEntryModule).mapEntry === "function";
}

export function isRunModule(mod: CustomMapEntryModule | CustomRunModule): mod is CustomRunModule {
	return typeof (mod as CustomRunModule).run === "function";
}

async function loadMapEntryModule(
	step: BackfillStep,
	ctx: BackfillCtx,
): Promise<CustomMapEntryModule["mapEntry"] | null> {
	if (!step.module) return null;
	if (!ctx.loadCustomModule) {
		throw new Error(`Backfill step ${step.id}: loadCustomModule not configured`);
	}
	const mod = await ctx.loadCustomModule(step.module);
	if (!isMapEntryModule(mod)) {
		throw new Error(`Backfill step ${step.id}: module must export mapEntry (preferred MVP shape)`);
	}
	return mod.mapEntry.bind(mod);
}

async function resolvePatch(
	step: BackfillStep,
	entry: ContentEntry,
	ctx: BackfillCtx,
): Promise<ContentPatch | null> {
	if (step.kind === "migrateBlocks") {
		throw new Error('resolvePatch does not handle kind:"migrateBlocks"');
	}
	if (step.kind !== "custom") {
		return applyTransform(step, entry);
	}
	if (!step.module) {
		throw new Error(`Backfill step ${step.id} kind:"custom" requires module`);
	}
	const mapEntry = await loadMapEntryModule(step, ctx);
	if (!mapEntry) {
		throw new Error(`Backfill step ${step.id} kind:"custom" requires module`);
	}
	return mapEntry(entry, step);
}

function isBlockRecord(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray(value);
}

/** Walk entry.data for blocks arrays; collect items (optionally filtered by _type). */
function collectBlocks(
	data: Record<string, unknown>,
	blockTypeSlug?: string,
): Array<Record<string, unknown>> {
	const out: Array<Record<string, unknown>> = [];
	for (const value of Object.values(data)) {
		if (!Array.isArray(value)) continue;
		for (const item of value) {
			if (!isBlockRecord(item)) continue;
			if (typeof item._type !== "string") continue;
			if (blockTypeSlug !== undefined && item._type !== blockTypeSlug) continue;
			out.push(item);
		}
	}
	return out;
}

function entryReferencesBlockType(data: Record<string, unknown>, blockTypeSlug: string): boolean {
	return collectBlocks(data, blockTypeSlug).length > 0;
}

function blocksAlreadyAtVersion(
	data: Record<string, unknown>,
	blockTypeSlug: string | undefined,
	currentVersion: number,
): boolean {
	const blocks = collectBlocks(data, blockTypeSlug);
	if (blocks.length === 0) return true;
	return blocks.every((b) => b._version === currentVersion);
}

function isStaleRevConflict(err: ContentHttpError): boolean {
	if (err.status !== 409) return false;
	return err.code !== "ENTRY_LOCKED";
}

function isEntryLocked(err: ContentHttpError): boolean {
	return err.status === 409 && err.code === "ENTRY_LOCKED";
}

async function defaultSleep(ms: number): Promise<void> {
	await new Promise((resolve) => setTimeout(resolve, ms));
}

function contentIdempotencyKey(
	ctx: BackfillCtx,
	op: "content.update" | "content.publish",
	entryId: string,
	locale: string,
): string | undefined {
	if (!ctx.idempotencyEnabled || !ctx.checkpointKey) return undefined;
	return generateIdempotencyKey({
		migrationId: ctx.checkpointKey.migrationId,
		stepIndex: ctx.checkpointKey.stepIndex,
		op,
		entryId,
		locale,
	});
}

async function updateWithRetry(
	ctx: BackfillCtx,
	step: BackfillStep,
	entryId: string,
	listLocale: string,
	initialRev: string,
	patch: ContentPatch,
	report: BackfillReport,
): Promise<ContentEntry | null> {
	const maxRetries = ctx.maxRetries ?? DEFAULT_MAX_RETRIES;
	const sleep = ctx.sleep ?? defaultSleep;
	let attempt = 0;
	let rev = initialRev;
	const idempotencyKey = contentIdempotencyKey(ctx, "content.update", entryId, listLocale);

	while (true) {
		try {
			const updated = await ctx.content.updateContent({
				collection: step.collection,
				id: entryId,
				_rev: rev,
				...(patch.data ? { data: patch.data } : {}),
				...(patch.references ? { references: patch.references } : {}),
				...(patch.migrateBlocks ? { migrateBlocks: true } : {}),
				...(idempotencyKey !== undefined ? { idempotencyKey } : {}),
			});
			return updated;
		} catch (err) {
			if (!isContentHttpError(err)) {
				report.errors.push({
					id: entryId,
					message: err instanceof Error ? err.message : String(err),
				});
				return null;
			}
			if (attempt >= maxRetries) {
				report.errors.push({ id: entryId, message: err.message });
				return null;
			}
			if (isStaleRevConflict(err) || isEntryLocked(err)) {
				report.conflictsRetried += 1;
				attempt += 1;
				if (isEntryLocked(err)) {
					await sleep(Math.min(1000 * attempt, 5000));
				}
				try {
					const fresh = await ctx.content.getContent({
						collection: step.collection,
						id: entryId,
					});
					rev = fresh._rev;
				} catch (getErr) {
					report.errors.push({
						id: entryId,
						message: getErr instanceof Error ? getErr.message : String(getErr),
					});
					return null;
				}
				continue;
			}
			report.errors.push({ id: entryId, message: err.message });
			return null;
		}
	}
}

/**
 * Shared per-entry path for all backfill kinds (copy|set|map|custom|migrateBlocks).
 * Preserves P-04 draft publish, `_rev` retry, and reference once-per-group.
 */
export async function processEntry(
	step: BackfillStep,
	entryId: string,
	listLocale: string,
	ctx: BackfillCtx,
	report: BackfillReport,
	writtenGroups: Set<string>,
): Promise<void> {
	report.visited += 1;

	let entry: ContentEntry;
	try {
		entry = await ctx.content.getContent({
			collection: step.collection,
			id: entryId,
		});
	} catch (err) {
		report.errors.push({
			id: entryId,
			message: err instanceof Error ? err.message : String(err),
		});
		return;
	}

	let draftPending = false;
	try {
		const compare = await ctx.content.compareContent({
			collection: step.collection,
			id: entryId,
		});
		draftPending = compare.draftPending;
	} catch {
		// Fall back: both live and draft revision pointers present.
		draftPending = Boolean(entry.liveRevisionId && entry.draftRevisionId);
	}

	let patch: ContentPatch | null;
	try {
		if (step.kind === "migrateBlocks") {
			if (step.blockTypeSlug && !entryReferencesBlockType(entry.data, step.blockTypeSlug)) {
				report.skippedNoop += 1;
				return;
			}

			let mapPatch: ContentPatch | null = null;
			if (step.module) {
				const mapEntry = await loadMapEntryModule(step, ctx);
				if (!mapEntry) {
					throw new Error(`Backfill step ${step.id} migrateBlocks module missing mapEntry`);
				}
				mapPatch = await mapEntry(entry, step);
			}

			let alreadyMigrated = false;
			if (step.blockTypeSlug && ctx.resolveBlockTypeCurrentVersion) {
				const currentVersion = await ctx.resolveBlockTypeCurrentVersion(step.blockTypeSlug);
				if (currentVersion !== null) {
					alreadyMigrated = blocksAlreadyAtVersion(entry.data, step.blockTypeSlug, currentVersion);
				}
			}

			if (alreadyMigrated && !mapPatch) {
				report.skippedNoop += 1;
				return;
			}

			patch = {
				migrateBlocks: true,
				...(mapPatch?.data ? { data: mapPatch.data } : {}),
				...(mapPatch?.references ? { references: mapPatch.references } : {}),
			};
		} else {
			patch = await resolvePatch(step, entry, ctx);
		}
	} catch (err) {
		report.errors.push({
			id: entryId,
			message: err instanceof Error ? err.message : String(err),
		});
		return;
	}

	if (!patch) {
		report.skippedNoop += 1;
		return;
	}

	if (step.reference) {
		let group = entry.translationGroup;
		if (!group) {
			try {
				const translations = await ctx.content.listTranslations({
					collection: step.collection,
					id: entryId,
				});
				group = translations.translationGroup || entryId;
			} catch {
				group = entryId;
			}
		}
		const key = group || entryId;
		if (writtenGroups.has(key)) {
			report.skippedNoop += 1;
			return;
		}
		writtenGroups.add(key);
	}

	const updated = await updateWithRetry(ctx, step, entryId, listLocale, entry._rev, patch, report);
	if (!updated) return;

	report.updated += 1;

	if (draftPending) {
		report.preservedDrafts.push({
			collection: step.collection,
			id: entryId,
			locale: entry.locale ?? listLocale,
		});
		return;
	}

	try {
		const publishKey = contentIdempotencyKey(ctx, "content.publish", entryId, listLocale);
		await ctx.content.publishContent({
			collection: step.collection,
			id: entryId,
			_rev: updated._rev,
			...(publishKey !== undefined ? { idempotencyKey: publishKey } : {}),
		});
		report.published += 1;
	} catch (err) {
		report.errors.push({
			id: entryId,
			message: err instanceof Error ? err.message : String(err),
		});
	}
}
