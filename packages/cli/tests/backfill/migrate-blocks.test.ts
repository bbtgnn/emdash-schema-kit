import type { BackfillStep } from "@bbtgnn/emdash-schema-kit-core";
import { describe, expect, it, vi } from "vitest";
import { createBackfillRunner } from "../../src/backfill/runner.js";
import type { BackfillContentClient } from "../../src/backfill/types.js";
import type { ContentEntry } from "../../src/content/port.js";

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

function makeContent(overrides: Partial<BackfillContentClient> = {}): BackfillContentClient {
	return {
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

const migrateStep: BackfillStep = {
	id: "migrate_blocks_pages_hero",
	collection: "pages",
	kind: "migrateBlocks",
	blockTypeSlug: "hero",
};

describe("BackfillRunner migrateBlocks (B1)", () => {
	it("sends migrateBlocks:true with _rev", async () => {
		const listContent = vi.fn(async () => ({
			items: [{ id: "1", data: {} }],
		}));
		const getContent = vi.fn(async () =>
			entry({
				id: "1",
				_rev: "rev-A",
				data: {
					layout: [{ _type: "hero", _version: 1, _key: "k1", heading: "Hi" }],
				},
			}),
		);
		const updateContent = vi.fn(async () =>
			entry({
				id: "1",
				_rev: "rev-B",
				data: {
					layout: [{ _type: "hero", _version: 2, _key: "k1", heading: "Hi" }],
				},
			}),
		);
		const content = makeContent({ listContent, getContent, updateContent });
		const report = await createBackfillRunner().run(migrateStep, {
			locales: ["en"],
			content,
			resolveBlockTypeCurrentVersion: async () => 2,
		});
		expect(report.updated).toBe(1);
		expect(updateContent).toHaveBeenCalledWith(
			expect.objectContaining({
				_rev: "rev-A",
				migrateBlocks: true,
			}),
		);
	});

	it("skips when matching blocks already at active version", async () => {
		const listContent = vi.fn(async () => ({ items: [{ id: "1", data: {} }] }));
		const getContent = vi.fn(async () =>
			entry({
				id: "1",
				_rev: "r",
				data: {
					layout: [{ _type: "hero", _version: 2, _key: "k1", heading: "Hi" }],
				},
			}),
		);
		const updateContent = vi.fn(async () => {
			throw new Error("must not update");
		});
		const content = makeContent({ listContent, getContent, updateContent });
		const report = await createBackfillRunner().run(migrateStep, {
			locales: ["en"],
			content,
			resolveBlockTypeCurrentVersion: async () => 2,
		});
		expect(report.skippedNoop).toBe(1);
		expect(report.updated).toBe(0);
		expect(updateContent).not.toHaveBeenCalled();
	});

	it("skips entries that do not reference blockTypeSlug", async () => {
		const listContent = vi.fn(async () => ({ items: [{ id: "1", data: {} }] }));
		const getContent = vi.fn(async () =>
			entry({
				id: "1",
				_rev: "r",
				data: {
					layout: [{ _type: "cta", _version: 1, _key: "k2", label: "Go" }],
				},
			}),
		);
		const updateContent = vi.fn(async () => {
			throw new Error("must not update");
		});
		const content = makeContent({ listContent, getContent, updateContent });
		const report = await createBackfillRunner().run(migrateStep, { locales: ["en"], content });
		expect(report.skippedNoop).toBe(1);
		expect(updateContent).not.toHaveBeenCalled();
	});

	it("mapEntry + migrateBlocks:true together", async () => {
		const step: BackfillStep = {
			...migrateStep,
			module: "./reshape.js",
		};
		const listContent = vi.fn(async () => ({ items: [{ id: "1", data: {} }] }));
		const getContent = vi.fn(async () =>
			entry({
				id: "1",
				_rev: "r1",
				data: {
					layout: [{ _type: "hero", _version: 1, _key: "k1", heading: "Hi" }],
				},
			}),
		);
		const updateContent = vi.fn(async () =>
			entry({
				id: "1",
				_rev: "r2",
				data: {
					layout: [{ _type: "hero", _version: 2, _key: "k1", title: "Hi" }],
				},
			}),
		);
		const content = makeContent({ listContent, getContent, updateContent });
		const loadCustomModule = vi.fn(async () => ({
			mapEntry: (e: ContentEntry) => ({
				data: {
					layout: (e.data.layout as Array<Record<string, unknown>>).map((b) => ({
						...b,
						_version: 2,
						title: b.heading,
						heading: undefined,
					})),
				},
			}),
		}));
		const report = await createBackfillRunner().run(step, {
			locales: ["en"],
			content,
			loadCustomModule,
			resolveBlockTypeCurrentVersion: async () => 2,
		});
		expect(report.updated).toBe(1);
		expect(updateContent).toHaveBeenCalledWith(
			expect.objectContaining({
				migrateBlocks: true,
				data: expect.objectContaining({
					layout: [expect.objectContaining({ _key: "k1", _version: 2, title: "Hi" })],
				}),
			}),
		);
	});

	it("P-04: draft-preserved still applies for migrateBlocks", async () => {
		const listContent = vi.fn(async () => ({ items: [{ id: "drafty", data: {} }] }));
		const getContent = vi.fn(async () =>
			entry({
				id: "drafty",
				_rev: "r1",
				locale: "en",
				data: {
					layout: [{ _type: "hero", _version: 1, _key: "k1", heading: "Hi" }],
				},
			}),
		);
		const compareContent = vi.fn(async () => ({
			hasChanges: true,
			live: {},
			draft: {},
			draftPending: true,
		}));
		const updateContent = vi.fn(async () => entry({ id: "drafty", data: {}, _rev: "r2" }));
		const publishContent = vi.fn(async () => {
			throw new Error("must not publish");
		});
		const content = makeContent({
			listContent,
			getContent,
			compareContent,
			updateContent,
			publishContent,
		});
		const report = await createBackfillRunner().run(migrateStep, {
			locales: ["en"],
			content,
			resolveBlockTypeCurrentVersion: async () => 2,
		});
		expect(report.updated).toBe(1);
		expect(report.published).toBe(0);
		expect(publishContent).not.toHaveBeenCalled();
		expect(report.preservedDrafts).toEqual([{ collection: "pages", id: "drafty", locale: "en" }]);
	});
});
