import { ContentHttpError } from "./http-error.js";
import type {
	CompareContentResult,
	ContentEntry,
	ContentPort,
	CreateContentParams,
	GetContentParams,
	ListContentPage,
	ListContentParams,
	ListTranslationsParams,
	ListTranslationsResult,
	PublishContentParams,
	UpdateContentParams,
} from "./port.js";

export type MemoryContentSeed = {
	collection: string;
	entry: ContentEntry;
};

function entryKey(collection: string, id: string, locale?: string | null): string {
	return `${collection}\0${id}\0${locale ?? ""}`;
}

function cloneEntry(entry: ContentEntry): ContentEntry {
	return {
		...entry,
		data: { ...entry.data },
		...(entry.references
			? {
					references: Object.fromEntries(
						Object.entries(entry.references).map(([k, v]) => [
							k,
							{ children: [...v.children], ...(v.nextCursor ? { nextCursor: v.nextCursor } : {}) },
						]),
					),
				}
			: {}),
	};
}

function bumpRev(rev: string): string {
	return `${rev}-m`;
}

/**
 * In-memory ContentPort for tests. Seeds optional entries; mutations update the store.
 */
export function createMemoryContentPort(seed: MemoryContentSeed[] = []): ContentPort {
	const store = new Map<string, { collection: string; entry: ContentEntry }>();
	for (const row of seed) {
		store.set(entryKey(row.collection, row.entry.id, row.entry.locale), {
			collection: row.collection,
			entry: cloneEntry(row.entry),
		});
	}

	function find(
		collection: string,
		id: string,
		locale?: string | null,
	): { key: string; entry: ContentEntry } | undefined {
		const exact = entryKey(collection, id, locale);
		const hit = store.get(exact);
		if (hit) return { key: exact, entry: hit.entry };
		if (locale !== undefined && locale !== null) return undefined;
		for (const [key, row] of store) {
			if (row.collection === collection && row.entry.id === id) {
				return { key, entry: row.entry };
			}
		}
		return undefined;
	}

	let nextId = 1;

	return {
		async createContent(params: CreateContentParams): Promise<ContentEntry> {
			const id = `mem-${nextId++}`;
			const entry: ContentEntry = {
				id,
				status: params.status ?? "draft",
				data: { ...params.data },
				_rev: "r0",
				locale: params.locale ?? null,
				translationGroup: params.translationOf ?? id,
				...(params.slug !== undefined ? { slug: params.slug } : {}),
			};
			store.set(entryKey(params.collection, id, entry.locale), {
				collection: params.collection,
				entry,
			});
			return cloneEntry(entry);
		},

		async listContent(params: ListContentParams): Promise<ListContentPage> {
			const items = [...store.values()]
				.filter((row) => {
					if (row.collection !== params.collection) return false;
					if (params.locale !== undefined && (row.entry.locale ?? null) !== params.locale) {
						return false;
					}
					if (params.status && params.status !== "all" && row.entry.status !== params.status) {
						return false;
					}
					return true;
				})
				.map((row) => ({
					id: row.entry.id,
					data: { ...row.entry.data },
					locale: row.entry.locale ?? null,
				}));
			const limit = params.limit ?? 100;
			const start = params.cursor ? Number.parseInt(params.cursor, 10) || 0 : 0;
			const page = items.slice(start, start + limit);
			const next = start + limit;
			return {
				items: page,
				...(next < items.length ? { nextCursor: String(next) } : {}),
				total: items.length,
			};
		},

		async getContent(params: GetContentParams): Promise<ContentEntry> {
			const hit = find(params.collection, params.id, params.locale);
			if (!hit) {
				throw new ContentHttpError(`getContent failed (HTTP 404)`, 404);
			}
			return cloneEntry(hit.entry);
		},

		async updateContent(params: UpdateContentParams): Promise<ContentEntry> {
			if (!params._rev) {
				throw new ContentHttpError("updateContent requires _rev", 400);
			}
			const hit = find(params.collection, params.id, params.locale);
			if (!hit) {
				throw new ContentHttpError(`updateContent failed (HTTP 404)`, 404);
			}
			if (hit.entry._rev !== params._rev) {
				throw new ContentHttpError("revision conflict", 409, "REVISION_CONFLICT");
			}
			const next: ContentEntry = {
				...hit.entry,
				data: params.data !== undefined ? { ...params.data } : { ...hit.entry.data },
				_rev: bumpRev(params._rev),
				...(params.locale !== undefined ? { locale: params.locale } : {}),
			};
			store.set(hit.key, { collection: params.collection, entry: next });
			return cloneEntry(next);
		},

		async publishContent(params: PublishContentParams): Promise<ContentEntry> {
			if (!params._rev) {
				throw new ContentHttpError("publishContent requires _rev", 400);
			}
			const hit = find(params.collection, params.id);
			if (!hit) {
				throw new ContentHttpError(`publishContent failed (HTTP 404)`, 404);
			}
			if (hit.entry._rev !== params._rev) {
				throw new ContentHttpError("revision conflict", 409, "REVISION_CONFLICT");
			}
			const next: ContentEntry = {
				...hit.entry,
				status: "published",
				_rev: bumpRev(params._rev),
			};
			store.set(hit.key, { collection: params.collection, entry: next });
			return cloneEntry(next);
		},

		async compareContent(params: {
			collection: string;
			id: string;
		}): Promise<CompareContentResult> {
			const hit = find(params.collection, params.id);
			if (!hit) {
				throw new ContentHttpError(`compareContent failed (HTTP 404)`, 404);
			}
			const live = { status: hit.entry.status, data: { ...hit.entry.data } };
			const draftPending = hit.entry.status === "draft";
			return {
				hasChanges: draftPending,
				live,
				draft: draftPending ? live : null,
				draftPending,
			};
		},

		async listTranslations(params: ListTranslationsParams): Promise<ListTranslationsResult> {
			const hit = find(params.collection, params.id);
			if (!hit) {
				throw new ContentHttpError(`listTranslations failed (HTTP 404)`, 404);
			}
			const group = hit.entry.translationGroup ?? hit.entry.id;
			const translations = [...store.values()]
				.filter(
					(row) =>
						row.collection === params.collection &&
						(row.entry.translationGroup ?? row.entry.id) === group,
				)
				.map((row) => ({
					id: row.entry.id,
					locale: row.entry.locale ?? null,
					slug: row.entry.slug ?? null,
					status: row.entry.status,
				}));
			return { translationGroup: group, translations };
		},
	};
}
