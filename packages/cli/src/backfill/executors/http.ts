import type { BackfillStep } from "@bbtgnn/emdash-schema-kit-core";
import { emptyReport, isRunModule, processEntry } from "../process-entry.js";
import type { BackfillCtx, BackfillRunner, BackfillReport } from "../types.js";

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
					limit: pageSize,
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
}
