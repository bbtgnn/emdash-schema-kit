import { describe, expect, it } from "vitest";
import { createMemoryContentPort } from "../../src/content/memory.js";
import { createOpenApiContentPort } from "../../src/content/openapi.js";
import type { ContentPort } from "../../src/content/port.js";
import { createBackfillContentClient } from "../../src/backfill/content-client.js";

describe("ContentPort", () => {
	it("OpenAPI factory and backfill wire-up share the ContentPort shape", () => {
		const fakeClient = {} as Parameters<typeof createOpenApiContentPort>[0];
		const openApi: ContentPort = createOpenApiContentPort(fakeClient);
		const backfill = createBackfillContentClient(fakeClient);
		expect(Object.keys(openApi).sort()).toEqual(Object.keys(backfill).sort());
		expect(openApi).toHaveProperty("listContent");
		expect(openApi).toHaveProperty("getContent");
		expect(openApi).toHaveProperty("updateContent");
		expect(openApi).toHaveProperty("publishContent");
		expect(openApi).toHaveProperty("compareContent");
		expect(openApi).toHaveProperty("listTranslations");
	});

	it("memory adapter lists, updates, and publishes seeded entries", async () => {
		const port = createMemoryContentPort([
			{
				collection: "posts",
				entry: {
					id: "p1",
					status: "draft",
					data: { title: "Hello" },
					_rev: "r0",
					locale: "en",
					translationGroup: "p1",
				},
			},
		]);

		const page = await port.listContent({ collection: "posts", locale: "en" });
		expect(page.items).toHaveLength(1);
		expect(page.total).toBe(1);

		const updated = await port.updateContent({
			collection: "posts",
			id: "p1",
			_rev: "r0",
			locale: "en",
			data: { title: "Hi" },
		});
		expect(updated.data.title).toBe("Hi");
		expect(updated._rev).toBe("r0-m");

		const published = await port.publishContent({
			collection: "posts",
			id: "p1",
			_rev: updated._rev,
		});
		expect(published.status).toBe("published");

		const compare = await port.compareContent({ collection: "posts", id: "p1" });
		expect(compare.draftPending).toBe(false);
	});
});
