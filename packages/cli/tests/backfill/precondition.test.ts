import type { DataPrecondition } from "@bbtgnn/emdash-schema-kit-core";
import { describe, expect, it, vi } from "vitest";
import { assertDataPrecondition } from "../../src/backfill/precondition.js";
import type { ListContentClient, ListContentPage } from "../../src/content/list-content.js";

function page(
	partial: Partial<ListContentPage> & { items: ListContentPage["items"] },
): ListContentPage {
	return partial;
}

describe("assertDataPrecondition", () => {
	it("fieldNonEmpty passes when all locales have values", async () => {
		const listContent = vi.fn(async (params: { locale?: string }) => {
			if (params.locale === "en") {
				return page({ items: [{ id: "1", data: { title: "a" } }] });
			}
			return page({ items: [{ id: "2", data: { title: "b" } }] });
		});
		const content: ListContentClient = { listContent };
		const pre: DataPrecondition = {
			id: "p1",
			collection: "posts",
			assert: "fieldNonEmpty",
			field: "title",
		};
		await expect(assertDataPrecondition(pre, { locales: ["en", "fr"], content })).resolves.toEqual({
			ok: true,
		});
	});

	it("fieldNonEmpty fails closed on empty value", async () => {
		const listContent = vi.fn(async () => page({ items: [{ id: "1", data: { title: "" } }] }));
		const pre: DataPrecondition = {
			id: "p1",
			collection: "posts",
			assert: "fieldNonEmpty",
			field: "title",
		};
		const result = await assertDataPrecondition(pre, {
			locales: ["en"],
			content: { listContent },
		});
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.preconditionId).toBe("p1");
			expect(result.message).toMatch(/fieldNonEmpty/);
		}
	});

	it("fieldUnique fails on duplicate within locale", async () => {
		const listContent = vi.fn(async () =>
			page({
				items: [
					{ id: "1", data: { slug_field: "same" } },
					{ id: "2", data: { slug_field: "same" } },
				],
			}),
		);
		const pre: DataPrecondition = {
			id: "p2",
			collection: "posts",
			assert: "fieldUnique",
			field: "slug_field",
		};
		const result = await assertDataPrecondition(pre, {
			locales: ["en"],
			content: { listContent },
		});
		expect(result.ok).toBe(false);
	});

	it("fieldsEqualAcrossLocales uses otherField as group key", async () => {
		const listContent = vi.fn(async (params: { locale?: string }) => {
			if (params.locale === "en") {
				return page({
					items: [{ id: "en1", data: { sku: "S1", flag: "x" } }],
				});
			}
			return page({
				items: [{ id: "fr1", data: { sku: "S1", flag: "y" } }],
			});
		});
		const pre: DataPrecondition = {
			id: "p3",
			collection: "posts",
			assert: "fieldsEqualAcrossLocales",
			field: "flag",
			otherField: "sku",
		};
		const result = await assertDataPrecondition(pre, {
			locales: ["en", "fr"],
			content: { listContent },
		});
		expect(result.ok).toBe(false);
	});

	it("fieldsEqualAcrossLocales passes when equal", async () => {
		const listContent = vi.fn(async (params: { locale?: string }) => {
			if (params.locale === "en") {
				return page({
					items: [{ id: "en1", data: { sku: "S1", flag: "same" } }],
				});
			}
			return page({
				items: [{ id: "fr1", data: { sku: "S1", flag: "same" } }],
			});
		});
		const pre: DataPrecondition = {
			id: "p3",
			collection: "posts",
			assert: "fieldsEqualAcrossLocales",
			field: "flag",
			otherField: "sku",
		};
		await expect(
			assertDataPrecondition(pre, { locales: ["en", "fr"], content: { listContent } }),
		).resolves.toEqual({ ok: true });
	});
});
