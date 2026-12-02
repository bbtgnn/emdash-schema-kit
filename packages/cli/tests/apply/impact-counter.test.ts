import { describe, expect, it, vi } from "vitest";
import { countDestructiveImpact, isNonEmptyFieldValue } from "../../src/apply/impact-counter.js";
import type { ListContentClient, ListContentPage } from "../../src/content/port.js";

function page(
	partial: Partial<ListContentPage> & { items: ListContentPage["items"] },
): ListContentPage {
	return partial;
}

describe("isNonEmptyFieldValue", () => {
	it("treats null/undefined/empty-string as empty", () => {
		expect(isNonEmptyFieldValue(null)).toBe(false);
		expect(isNonEmptyFieldValue(undefined)).toBe(false);
		expect(isNonEmptyFieldValue("")).toBe(false);
	});

	it("counts numbers, booleans, non-empty arrays/objects/strings", () => {
		expect(isNonEmptyFieldValue(0)).toBe(true);
		expect(isNonEmptyFieldValue(false)).toBe(true);
		expect(isNonEmptyFieldValue("x")).toBe(true);
		expect(isNonEmptyFieldValue([1])).toBe(true);
		expect(isNonEmptyFieldValue([])).toBe(false);
		expect(isNonEmptyFieldValue({ a: 1 })).toBe(true);
		expect(isNonEmptyFieldValue({})).toBe(false);
	});
});

describe("countDestructiveImpact", () => {
	it("counts non-empty deleteField values per locale with pagination", async () => {
		const listContent = vi.fn(async (params: { locale?: string; cursor?: string }) => {
			if (params.locale === "en" && !params.cursor) {
				return page({
					items: [
						{ id: "1", data: { legacy: "a" } },
						{ id: "2", data: { legacy: "" } },
					],
					nextCursor: "c2",
				});
			}
			if (params.locale === "en" && params.cursor === "c2") {
				return page({
					items: [{ id: "3", data: { legacy: "b" } }],
				});
			}
			if (params.locale === "fr") {
				return page({
					items: [
						{ id: "4", data: { legacy: "x" } },
						{ id: "5", data: { legacy: null } },
					],
				});
			}
			return page({ items: [] });
		});

		const content: ListContentClient = { listContent };
		const result = await countDestructiveImpact(
			{
				op: "deleteField",
				class: "destructive",
				collectionSlug: "posts",
				fieldSlug: "legacy",
			},
			["en", "fr"],
			{ content },
		);

		expect(result).toEqual({
			perLocale: { en: 2, fr: 1 },
			total: 3,
		});
		expect(listContent).toHaveBeenCalled();
	});

	it("pages deleteCollection to completion even when total is present", async () => {
		const listContent = vi.fn(async (params: { locale?: string; cursor?: string }) => {
			if (params.locale === "en" && !params.cursor) {
				return page({
					items: [
						{ id: "1", data: {} },
						{ id: "2", data: {} },
					],
					nextCursor: "n",
					// Inflated / inconsistent total must not short-circuit paging.
					total: 99,
				});
			}
			if (params.locale === "en" && params.cursor === "n") {
				return page({ items: [{ id: "3", data: {} }], total: 99 });
			}
			if (params.locale === "fr") {
				return page({ items: [{ id: "4", data: {} }], total: 3 });
			}
			return page({ items: [] });
		});

		const result = await countDestructiveImpact(
			{
				op: "deleteCollection",
				class: "destructive",
				collectionSlug: "legacy_posts",
			},
			["en", "fr"],
			{ content: { listContent } },
		);

		expect(result).toEqual({
			perLocale: { en: 3, fr: 1 },
			total: 4,
		});
		expect(listContent).toHaveBeenCalledTimes(3);
	});

	it("pages deleteCollection when total is absent", async () => {
		const listContent = vi.fn(async (params: { locale?: string; cursor?: string }) => {
			if (params.locale === "en" && !params.cursor) {
				return page({
					items: [
						{ id: "1", data: {} },
						{ id: "2", data: {} },
					],
					nextCursor: "n",
				});
			}
			if (params.locale === "en" && params.cursor === "n") {
				return page({ items: [{ id: "3", data: {} }] });
			}
			return page({ items: [] });
		});

		const result = await countDestructiveImpact(
			{
				op: "deleteCollection",
				class: "destructive",
				collectionSlug: "legacy_posts",
			},
			["en"],
			{ content: { listContent } },
		);

		expect(result).toEqual({ perLocale: { en: 3 }, total: 3 });
	});

	it("returns zeros for empty content", async () => {
		const listContent = vi.fn(async () => page({ items: [], total: 0 }));
		const result = await countDestructiveImpact(
			{
				op: "deleteField",
				class: "destructive",
				collectionSlug: "posts",
				fieldSlug: "legacy",
			},
			["en"],
			{ content: { listContent } },
		);
		expect(result).toEqual({ perLocale: { en: 0 }, total: 0 });
	});

	it("uses the injected ListContentClient without building a ContentPort adapter", async () => {
		const listContent = vi.fn(async () =>
			page({
				items: [{ id: "1", data: { legacy: "kept" } }],
			}),
		);
		const content: ListContentClient = { listContent };

		await countDestructiveImpact(
			{
				op: "deleteField",
				class: "destructive",
				collectionSlug: "posts",
				fieldSlug: "legacy",
			},
			["en"],
			{ content },
		);

		expect(listContent).toHaveBeenCalledWith(
			expect.objectContaining({
				collection: "posts",
				locale: "en",
				status: "all",
			}),
		);
		expect(listContent.mock.calls).toHaveLength(1);
	});
});
