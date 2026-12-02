import type { BackfillStep } from "@bbtgnn/emdash-schema-kit-core";
import { tryHandlesEnumeration } from "../handles-enumeration.js";
import { createClaimGroup, emptyReport, foldEntryOutcome, processEntry } from "../process-entry.js";
import type { BackfillCtx, BackfillReport, BackfillRunner } from "../types.js";

const DEFAULT_PAGE_SIZE = 100;

/**
 * Sequential M7 locale × cursor loop. Default BackfillRunner adapter.
 */
export class HttpBackfillRunner implements BackfillRunner {
	readonly mode = "http" as const;
	readonly #pageSize: number;

	constructor(options?: { pageSize?: number }) {
		this.#pageSize =
			options?.pageSize && options.pageSize > 0 ? options.pageSize : DEFAULT_PAGE_SIZE;
	}

	async run(step: BackfillStep, ctx: BackfillCtx): Promise<BackfillReport> {
		const report = emptyReport(step.id);
		const pageSize = ctx.pageSize && ctx.pageSize > 0 ? ctx.pageSize : this.#pageSize;

		if (await tryHandlesEnumeration(step, ctx, report)) return report;

		const writtenGroups = new Set<string>();
		const tryClaimGroup = createClaimGroup(writtenGroups);

		for (const locale of ctx.locales) {
			let cursor: string | undefined;
			do {
				await ctx.renewLock?.();
				const page = await ctx.content.listContent({
					collection: step.collection,
					locale,
					status: "all",
					limit: pageSize,
					...(cursor !== undefined ? { cursor } : {}),
				});

				for (const item of page.items) {
					if (!item.id) continue;
					await ctx.renewLock?.();
					const outcome = await processEntry(step, item.id, locale, ctx, tryClaimGroup);
					foldEntryOutcome(report, outcome);
				}

				cursor = page.nextCursor;
			} while (cursor);
		}

		return report;
	}
}
