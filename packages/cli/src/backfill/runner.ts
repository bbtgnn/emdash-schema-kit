import type { BackfillStep } from "@emdash-schema-kit/core";
import type { ContentEntry } from "../content/get-content.js";
import { type ContentHttpError, isContentHttpError } from "../content/http-error.js";
import { applyTransform } from "./transforms.js";
import type {
	BackfillCtx,
	BackfillReport,
	ContentPatch,
	CustomMapEntryModule,
	CustomRunModule,
} from "./types.js";

const DEFAULT_MAX_RETRIES = 5;
const PAGE_LIMIT = 100;

function emptyReport(stepId: string): BackfillReport {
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

function isMapEntryModule(
	mod: CustomMapEntryModule | CustomRunModule,
): mod is CustomMapEntryModule {
	return typeof (mod as CustomMapEntryModule).mapEntry === "function";
}

function isRunModule(mod: CustomMapEntryModule | CustomRunModule): mod is CustomRunModule {
	return typeof (mod as CustomRunModule).run === "function";
}

async function resolvePatch(
	step: BackfillStep,
	entry: ContentEntry,
	ctx: BackfillCtx,
): Promise<ContentPatch | null> {
	if (step.kind !== "custom") {
		return applyTransform(step, entry);
	}
	if (!step.module) {
		throw new Error(`Backfill step ${step.id} kind:"custom" requires module`);
	}
	if (!ctx.loadCustomModule) {
		throw new Error(`Backfill step ${step.id}: loadCustomModule not configured`);
	}
	const mod = await ctx.loadCustomModule(step.module);
	if (!isMapEntryModule(mod)) {
		throw new Error(
			`Backfill step ${step.id}: custom module must export mapEntry (preferred MVP shape)`,
		);
	}
	return mod.mapEntry(entry, step);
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

async function updateWithRetry(
	ctx: BackfillCtx,
	step: BackfillStep,
	entryId: string,
	initialRev: string,
	patch: ContentPatch,
	report: BackfillReport,
): Promise<ContentEntry | null> {
	const maxRetries = ctx.maxRetries ?? DEFAULT_MAX_RETRIES;
	const sleep = ctx.sleep ?? defaultSleep;
	let attempt = 0;
	let rev = initialRev;

	while (true) {
		try {
			const updated = await ctx.content.updateContent({
				collection: step.collection,
				id: entryId,
				_rev: rev,
				...(patch.data ? { data: patch.data } : {}),
				...(patch.references ? { references: patch.references } : {}),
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

async function processEntry(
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
		patch = await resolvePatch(step, entry, ctx);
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

	const updated = await updateWithRetry(ctx, step, entryId, entry._rev, patch, report);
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
		await ctx.content.publishContent({
			collection: step.collection,
			id: entryId,
			_rev: updated._rev,
		});
		report.published += 1;
	} catch (err) {
		report.errors.push({
			id: entryId,
			message: err instanceof Error ? err.message : String(err),
		});
	}
}

/**
 * Run one backfill step: locales × cursor pages × DB ids × `_rev` × conflict retry × P-04 × refs.
 */
export async function runBackfillStep(
	step: BackfillStep,
	ctx: BackfillCtx,
): Promise<BackfillReport> {
	const report = emptyReport(step.id);

	if (step.kind === "custom" && step.handlesEnumeration) {
		if (!step.module || !ctx.loadCustomModule) {
			report.errors.push({
				id: step.id,
				message: "custom handlesEnumeration requires module + loadCustomModule",
			});
			return report;
		}
		const mod = await ctx.loadCustomModule(step.module);
		if (!isRunModule(mod)) {
			report.errors.push({
				id: step.id,
				message: "handlesEnumeration custom module must export run(ctx)",
			});
			return report;
		}
		await mod.run({
			content: ctx.content,
			locales: ctx.locales,
			collection: step.collection,
			step,
			report,
		});
		return report;
	}

	const writtenGroups = new Set<string>();

	for (const locale of ctx.locales) {
		let cursor: string | undefined;
		do {
			const page = await ctx.content.listContent({
				collection: step.collection,
				locale,
				status: "all",
				limit: PAGE_LIMIT,
				...(cursor !== undefined ? { cursor } : {}),
			});

			for (const item of page.items) {
				if (!item.id) continue;
				await processEntry(step, item.id, locale, ctx, report, writtenGroups);
			}

			cursor = page.nextCursor;
		} while (cursor);
	}

	return report;
}
