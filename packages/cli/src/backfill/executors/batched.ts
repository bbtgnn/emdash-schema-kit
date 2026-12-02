import type { BackfillStep } from "@bbtgnn/emdash-schema-kit-core";
import type { BackfillCheckpoint } from "../checkpoint.js";
import { tryHandlesEnumeration } from "../handles-enumeration.js";
import { createClaimGroup, emptyReport, foldEntryOutcome, processEntry } from "../process-entry.js";
import { coalesceRenew } from "../renew-lock.js";
import type { BackfillCtx, BackfillReport, BackfillRunner } from "../types.js";

const DEFAULT_PAGE_SIZE = 100;
const DEFAULT_CONCURRENCY = 8;

async function mapPool<T>(
	items: T[],
	concurrency: number,
	worker: (item: T) => Promise<void>,
): Promise<void> {
	if (items.length === 0) return;
	const limit = Math.max(1, concurrency);
	let next = 0;
	let aborted = false;
	let firstError: unknown;
	const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
		while (!aborted) {
			const index = next;
			next += 1;
			if (index >= items.length) return;
			const item = items[index];
			if (item === undefined) return;
			try {
				await worker(item);
			} catch (err) {
				if (!aborted) {
					aborted = true;
					firstError = err;
				}
				return;
			}
		}
	});
	await Promise.all(runners);
	if (aborted) throw firstError;
}

function applyCheckpointToReport(report: BackfillReport, checkpoint: BackfillCheckpoint): void {
	report.visited = checkpoint.counters.visited;
	report.updated = checkpoint.counters.updated;
	report.published = checkpoint.counters.published;
	report.skippedNoop = checkpoint.counters.skippedNoop;
	report.conflictsRetried = checkpoint.counters.conflictsRetried;
	report.preservedDrafts = checkpoint.preservedDrafts.map((d) => ({ ...d }));
}

function snapshotCheckpoint(
	step: BackfillStep,
	key: { migrationId: string; stepIndex: number },
	locale: string,
	cursor: string | undefined,
	completedLocales: string[],
	writtenGroups: Set<string>,
	report: BackfillReport,
): BackfillCheckpoint {
	return {
		migrationId: key.migrationId,
		stepIndex: key.stepIndex,
		stepId: step.id,
		locale,
		...(cursor !== undefined ? { cursor } : {}),
		completedLocales: [...completedLocales],
		writtenGroups: [...writtenGroups],
		counters: {
			visited: report.visited,
			updated: report.updated,
			published: report.published,
			skippedNoop: report.skippedNoop,
			conflictsRetried: report.conflictsRetried,
		},
		preservedDrafts: report.preservedDrafts.map((d) => ({ ...d })),
		updatedAt: new Date().toISOString(),
	};
}

/**
 * Concurrent BackfillRunner adapter with page-granular checkpoints (large-site mode).
 * Still uses ContentPort REST — not ORM (A-01/A-03).
 */
export class BatchedBackfillRunner implements BackfillRunner {
	readonly mode = "batched" as const;
	readonly #pageSize: number;
	readonly #concurrency: number;

	constructor(options?: { pageSize?: number; concurrency?: number }) {
		this.#pageSize =
			options?.pageSize && options.pageSize > 0 ? options.pageSize : DEFAULT_PAGE_SIZE;
		this.#concurrency =
			options?.concurrency && options.concurrency > 0 ? options.concurrency : DEFAULT_CONCURRENCY;
	}

	async run(step: BackfillStep, ctx: BackfillCtx): Promise<BackfillReport> {
		const report = emptyReport(step.id);
		const pageSize = ctx.pageSize && ctx.pageSize > 0 ? ctx.pageSize : this.#pageSize;
		const concurrency =
			ctx.concurrency && ctx.concurrency > 0 ? ctx.concurrency : this.#concurrency;
		const renewLock = ctx.renewLock ? coalesceRenew(ctx.renewLock) : undefined;
		const effectiveCtx = renewLock !== undefined ? { ...ctx, renewLock } : ctx;

		if (await tryHandlesEnumeration(step, effectiveCtx, report)) return report;

		const store = ctx.checkpointStore;
		const key = ctx.checkpointKey;
		const writtenGroups = new Set<string>();
		const tryClaimGroup = createClaimGroup(writtenGroups);
		let completedLocales: string[] = [];
		let resumeLocale: string | undefined;
		let resumeCursor: string | undefined;

		if (store && key) {
			const existing = await store.load(key.migrationId, key.stepIndex);
			if (existing && existing.stepId === step.id) {
				applyCheckpointToReport(report, existing);
				for (const g of existing.writtenGroups) writtenGroups.add(g);
				completedLocales = [...existing.completedLocales];
				resumeLocale = existing.locale;
				resumeCursor = existing.cursor;
			}
		}

		const completedSet = new Set(completedLocales);
		let skippingToResume = Boolean(resumeLocale);

		for (const locale of ctx.locales) {
			if (completedSet.has(locale)) continue;

			if (skippingToResume) {
				if (locale !== resumeLocale) continue;
				skippingToResume = false;
			}

			let cursor: string | undefined = locale === resumeLocale ? resumeCursor : undefined;
			// Only apply resume cursor once.
			if (locale === resumeLocale) {
				resumeLocale = undefined;
				resumeCursor = undefined;
			}

			do {
				await renewLock?.();
				const page = await ctx.content.listContent({
					collection: step.collection,
					locale,
					status: "all",
					limit: pageSize,
					...(cursor !== undefined ? { cursor } : {}),
				});

				const ids = page.items.map((item) => item.id).filter((id): id is string => Boolean(id));
				await mapPool(ids, concurrency, async (id) => {
					await renewLock?.();
					const outcome = await processEntry(step, id, locale, effectiveCtx, tryClaimGroup);
					foldEntryOutcome(report, outcome);
				});

				cursor = page.nextCursor;

				if (store && key) {
					await renewLock?.();
					if (cursor) {
						await store.save(
							snapshotCheckpoint(
								step,
								key,
								locale,
								cursor,
								completedLocales,
								writtenGroups,
								report,
							),
						);
					} else {
						completedLocales = [...completedLocales, locale];
						const nextLocale = ctx.locales.find((l) => !completedLocales.includes(l)) ?? locale;
						await store.save(
							snapshotCheckpoint(
								step,
								key,
								nextLocale,
								undefined,
								completedLocales,
								writtenGroups,
								report,
							),
						);
					}
				}
			} while (cursor);
		}

		if (store && key && report.errors.length === 0) {
			await renewLock?.();
			await store.clear(key.migrationId, key.stepIndex);
		}

		return report;
	}
}
