import type { DataPrecondition } from "@bbtgnn/emdash-schema-kit-core";
import { isNonEmptyFieldValue } from "../content/field-value.js";
import type {
	ContentEntry,
	GetContentParams,
	ListContentClient,
	ListContentPage,
	ListContentParams,
} from "../content/port.js";

export type PreconditionContentClient = ListContentClient & {
	getContent?: (params: GetContentParams) => Promise<ContentEntry>;
};

export type PreconditionCtx = {
	locales: string[];
	content: PreconditionContentClient;
	/** Optional throttled lock-renewal heartbeat for long-running precondition scans. */
	renewLock?: () => Promise<void>;
};

export type PreconditionResult =
	| { ok: true }
	| { ok: false; message: string; preconditionId: string };

const PAGE_LIMIT = 100;

type EntryRow = {
	id: string;
	locale: string;
	data: Record<string, unknown>;
	translationGroup: string;
};

async function collectEntries(ctx: PreconditionCtx, collection: string): Promise<EntryRow[]> {
	const rows: EntryRow[] = [];
	for (const locale of ctx.locales) {
		let cursor: string | undefined;
		do {
			await ctx.renewLock?.();
			const page: ListContentPage = await ctx.content.listContent({
				collection,
				locale,
				status: "all",
				limit: PAGE_LIMIT,
				...(cursor !== undefined ? { cursor } : {}),
			} satisfies ListContentParams);
			for (const item of page.items) {
				if (!item.id) continue;
				await ctx.renewLock?.();
				// Prefer getContent: list status=all returns live/published data, while P-04
				// backfills write the working revision (draft when draftPending).
				let data = item.data;
				let translationGroup = item.id;
				if (ctx.content.getContent) {
					try {
						const full = await ctx.content.getContent({ collection, id: item.id });
						data = full.data;
						translationGroup = full.translationGroup || item.id;
					} catch {
						translationGroup = item.id;
					}
				}
				rows.push({
					id: item.id,
					locale,
					data,
					translationGroup,
				});
			}
			cursor = page.nextCursor;
		} while (cursor);
	}
	return rows;
}

function canonicalize(value: unknown): string {
	return JSON.stringify(value) ?? "undefined";
}

/**
 * Cursor-scan data precondition. Fail closed on any violation.
 */
export async function assertDataPrecondition(
	pre: DataPrecondition,
	ctx: PreconditionCtx,
): Promise<PreconditionResult> {
	const rows = await collectEntries(ctx, pre.collection);

	if (pre.assert === "fieldNonEmpty") {
		for (const row of rows) {
			const checkValue = row.data[pre.field];
			if (!isNonEmptyFieldValue(checkValue)) {
				return {
					ok: false,
					preconditionId: pre.id,
					message: `fieldNonEmpty failed for ${pre.collection}.${pre.field} on entry ${row.id} (locale ${row.locale})`,
				};
			}
		}
		return { ok: true };
	}

	if (pre.assert === "fieldUnique") {
		const seenByLocale = new Map<string, Map<string, string>>();
		for (const row of rows) {
			const checkValue = row.data[pre.field];
			if (!isNonEmptyFieldValue(checkValue)) continue;
			const key = canonicalize(checkValue);
			let localeMap = seenByLocale.get(row.locale);
			if (!localeMap) {
				localeMap = new Map();
				seenByLocale.set(row.locale, localeMap);
			}
			const prior = localeMap.get(key);
			if (prior !== undefined) {
				return {
					ok: false,
					preconditionId: pre.id,
					message: `fieldUnique failed for ${pre.collection}.${pre.field}: entries ${prior} and ${row.id} share value in locale ${row.locale}`,
				};
			}
			localeMap.set(key, row.id);
		}
		return { ok: true };
	}

	// fieldsEqualAcrossLocales — prefer otherField as explicit group key; else translationGroup from get.
	const groups = new Map<string, EntryRow[]>();
	for (const row of rows) {
		const groupKey = pre.otherField ? canonicalize(row.data[pre.otherField]) : row.translationGroup;
		const list = groups.get(groupKey) ?? [];
		list.push(row);
		groups.set(groupKey, list);
	}

	for (const [groupKey, members] of groups) {
		if (members.length < 2) continue;
		const first = members[0]?.data[pre.field];
		for (const member of members.slice(1)) {
			if (canonicalize(member.data[pre.field]) !== canonicalize(first)) {
				return {
					ok: false,
					preconditionId: pre.id,
					message: `fieldsEqualAcrossLocales failed for ${pre.collection}.${pre.field} in group ${groupKey}`,
				};
			}
		}
	}

	return { ok: true };
}
