import { describe, expect, it } from "vitest";
import { createMemoryContentPort } from "../../src/content/memory.js";
import { createOpenApiContentPort } from "../../src/content/openapi.js";
import type { ContentPort } from "../../src/content/port.js";

describe("ContentPort", () => {
	it("OpenAPI adapter exposes the ContentPort shape", () => {
		const fakeClient = {} as Parameters<typeof createOpenApiContentPort>[0];
		const openApi: ContentPort = createOpenApiContentPort(fakeClient);
		expect(openApi).toHaveProperty("createContent");
		expect(openApi).toHaveProperty("listContent");
		expect(openApi).toHaveProperty("getContent");
		expect(openApi).toHaveProperty("updateContent");
		expect(openApi).toHaveProperty("publishContent");
		expect(openApi).toHaveProperty("compareContent");
		expect(openApi).toHaveProperty("listTranslations");
	});

	it("memory adapter creates, lists, updates, and publishes entries", async () => {
		const port = createMemoryContentPort();

		const created = await port.createContent({
			collection: "posts",
			data: { title: "Hello" },
			locale: "en",
		});
		expect(created.status).toBe("draft");
		expect(created.data.title).toBe("Hello");
		expect(created._rev).toBe("r0");

		const page = await port.listContent({ collection: "posts", locale: "en" });
		expect(page.items).toHaveLength(1);
		expect(page.total).toBe(1);

		const updated = await port.updateContent({
			collection: "posts",
			id: created.id,
			_rev: created._rev,
			locale: "en",
			data: { title: "Hi" },
		});
		expect(updated.data.title).toBe("Hi");
		expect(updated._rev).toBe("r0-m");

		const published = await port.publishContent({
			collection: "posts",
			id: created.id,
			_rev: updated._rev,
		});
		expect(published.status).toBe("published");

		const compare = await port.compareContent({ collection: "posts", id: created.id });
		expect(compare.draftPending).toBe(false);
	});
});
