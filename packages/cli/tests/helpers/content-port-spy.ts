import { vi } from "vitest";
import type { ContentEntry, ContentPort } from "../../src/content/port.js";

function entry(
	partial: Partial<ContentEntry> & Pick<ContentEntry, "id" | "data" | "_rev">,
): ContentEntry {
	return {
		status: "published",
		locale: "en",
		translationGroup: partial.id,
		...partial,
	};
}

/**
 * ContentPort spy adapter for tests that need per-method vi.fn overrides/assertions.
 * Prefer {@link createMemoryContentPort} when store semantics matter more than spy granularity.
 */
export function createContentPortSpy(overrides: Partial<ContentPort> = {}): ContentPort {
	return {
		createContent: vi.fn(async ({ data, locale, slug }) =>
			entry({
				id: "created",
				data,
				_rev: "r0",
				status: "draft",
				...(locale !== undefined ? { locale } : {}),
				...(slug !== undefined ? { slug } : {}),
			}),
		),
		listContent: vi.fn(async () => ({ items: [] })),
		getContent: vi.fn(async ({ id }) => entry({ id, data: {}, _rev: "r0" })),
		updateContent: vi.fn(async ({ id, _rev, data }) =>
			entry({ id, data: data ?? {}, _rev: `${_rev}-u` }),
		),
		publishContent: vi.fn(async ({ id, _rev }) =>
			entry({ id, data: {}, _rev: `${_rev}-p`, status: "published" }),
		),
		compareContent: vi.fn(async () => ({
			hasChanges: false,
			live: { status: "published" },
			draft: null,
			draftPending: false,
		})),
		listTranslations: vi.fn(async ({ id }) => ({
			translationGroup: id,
			translations: [{ id, locale: "en", slug: null, status: "published" }],
		})),
		...overrides,
	};
}
