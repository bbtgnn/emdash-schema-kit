import type { BackfillStep } from "@bbtgnn/emdash-schema-kit-core";
import { describe, expect, it, vi } from "vitest";
import { createBackfillRunner } from "../../src/backfill/executors/create.js";
import type { BackfillCtx } from "../../src/backfill/types.js";
import { ContentHttpError } from "../../src/content/http-error.js";
import type { ContentEntry, ListContentPage } from "../../src/content/port.js";
import { createContentPortSpy } from "../helpers/content-port-spy.js";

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

const copyStep: BackfillStep = {
	id: "copy-title",
	collection: "posts",
	kind: "copy",
	fromField: "old_title",
	toField: "new_title",
};

describe("BackfillRunner", () => {
	it("iterates every injected locale", async () => {
		const listContent = vi.fn(async (params: { locale?: string }) => {
			if (params.locale === "en") {
				return { items: [{ id: "en1", data: { old_title: "A" } }] };
			}
			if (params.locale === "fr") {
				return { items: [{ id: "fr1", data: { old_title: "B" } }] };
			}
			return { items: [] };
		});
		const getContent = vi.fn(async ({ id }: { id: string }) => {
			if (id === "en1") return entry({ id, data: { old_title: "A" }, _rev: "re", locale: "en" });
			return entry({ id, data: { old_title: "B" }, _rev: "rf", locale: "fr" });
		});
		const content = createContentPortSpy({ listContent, getContent });
		const ctx: BackfillCtx = { locales: ["en", "fr"], content };

		const report = await createBackfillRunner().run(copyStep, ctx);
		expect(report.visited).toBe(2);
		expect(report.updated).toBe(2);
		expect(listContent.mock.calls.map((c) => c[0].locale).sort()).toEqual(["en", "fr"]);
	});

	it("follows cursor pagination until nextCursor is absent", async () => {
		const listContent = vi.fn(async (params: { cursor?: string }) => {
			if (!params.cursor) {
				return {
					items: [{ id: "1", data: { old_title: "a" } }],
					nextCursor: "page2",
				} satisfies ListContentPage;
			}
			if (params.cursor === "page2") {
				return { items: [{ id: "2", data: { old_title: "b" } }] };
			}
			return { items: [] };
		});
		const getContent = vi.fn(async ({ id }: { id: string }) =>
			entry({
				id,
				data: { old_title: id === "1" ? "a" : "b" },
				_rev: `r-${id}`,
			}),
		);
		const content = createContentPortSpy({ listContent, getContent });
		const report = await createBackfillRunner().run(copyStep, {
			locales: ["en"],
			content,
		});
		expect(report.visited).toBe(2);
		expect(listContent).toHaveBeenCalledTimes(2);
		expect(listContent.mock.calls[1]?.[0].cursor).toBe("page2");
	});

	it("uses database ids from list items for get/update/publish", async () => {
		const listContent = vi.fn(async () => ({
			items: [{ id: "01DBID", data: { old_title: "x" } }],
		}));
		const getContent = vi.fn(async ({ id }: { id: string }) =>
			entry({ id, data: { old_title: "x" }, _rev: "r1" }),
		);
		const updateContent = vi.fn(async ({ id, _rev }: { id: string; _rev: string }) =>
			entry({ id, data: { old_title: "x", new_title: "x" }, _rev: `${_rev}-u` }),
		);
		const publishContent = vi.fn(async ({ id, _rev }: { id: string; _rev: string }) =>
			entry({ id, data: {}, _rev: `${_rev}-p`, status: "published" }),
		);
		const content = createContentPortSpy({
			listContent,
			getContent,
			updateContent,
			publishContent,
		});
		await createBackfillRunner().run(copyStep, { locales: ["en"], content });
		expect(getContent).toHaveBeenCalledWith(
			expect.objectContaining({ collection: "posts", id: "01DBID" }),
		);
		expect(updateContent).toHaveBeenCalledWith(
			expect.objectContaining({ collection: "posts", id: "01DBID" }),
		);
		expect(publishContent).toHaveBeenCalledWith(
			expect.objectContaining({ collection: "posts", id: "01DBID" }),
		);
	});

	it("always sends _rev on update and publish", async () => {
		const listContent = vi.fn(async () => ({
			items: [{ id: "1", data: { old_title: "t" } }],
		}));
		const getContent = vi.fn(async () =>
			entry({ id: "1", data: { old_title: "t" }, _rev: "rev-A" }),
		);
		const updateContent = vi.fn(async () =>
			entry({ id: "1", data: { old_title: "t", new_title: "t" }, _rev: "rev-B" }),
		);
		const publishContent = vi.fn(async () =>
			entry({ id: "1", data: {}, _rev: "rev-C", status: "published" }),
		);
		const content = createContentPortSpy({
			listContent,
			getContent,
			updateContent,
			publishContent,
		});
		await createBackfillRunner().run(copyStep, { locales: ["en"], content });
		expect(updateContent).toHaveBeenCalledWith(expect.objectContaining({ _rev: "rev-A" }));
		expect(publishContent).toHaveBeenCalledWith(expect.objectContaining({ _rev: "rev-B" }));
	});

	it("retries stale-rev 409 up to 5 times then succeeds", async () => {
		const listContent = vi.fn(async () => ({
			items: [{ id: "1", data: { old_title: "t" } }],
		}));
		let gets = 0;
		const getContent = vi.fn(async () => {
			gets += 1;
			return entry({ id: "1", data: { old_title: "t" }, _rev: `rev-${gets}` });
		});
		let updates = 0;
		const updateContent = vi.fn(async () => {
			updates += 1;
			if (updates <= 3) {
				throw new ContentHttpError("stale revision", 409, "CONFLICT");
			}
			return entry({ id: "1", data: { old_title: "t", new_title: "t" }, _rev: "rev-ok" });
		});
		const content = createContentPortSpy({ listContent, getContent, updateContent });
		const report = await createBackfillRunner().run(copyStep, { locales: ["en"], content });
		expect(report.updated).toBe(1);
		expect(report.conflictsRetried).toBe(3);
		expect(updateContent).toHaveBeenCalledTimes(4);
		expect(getContent.mock.calls.length).toBeGreaterThan(1);
	});

	it("records error after exceeding conflict retries", async () => {
		const listContent = vi.fn(async () => ({
			items: [{ id: "1", data: { old_title: "t" } }],
		}));
		const getContent = vi.fn(async () => entry({ id: "1", data: { old_title: "t" }, _rev: "r" }));
		const updateContent = vi.fn(async () => {
			throw new ContentHttpError("stale", 409, "CONFLICT");
		});
		const content = createContentPortSpy({ listContent, getContent, updateContent });
		const report = await createBackfillRunner().run(copyStep, {
			locales: ["en"],
			content,
			maxRetries: 5,
			sleep: async () => {},
		});
		expect(report.errors).toHaveLength(1);
		expect(report.errors[0]?.id).toBe("1");
		expect(report.updated).toBe(0);
		expect(updateContent).toHaveBeenCalledTimes(6); // initial + 5 retries
	});

	it("P-04: pending draft → update without publish, list preservedDrafts", async () => {
		const listContent = vi.fn(async () => ({
			items: [{ id: "drafty", data: { old_title: "t" } }],
		}));
		const getContent = vi.fn(async () =>
			entry({ id: "drafty", data: { old_title: "t" }, _rev: "r1", locale: "en" }),
		);
		const compareContent = vi.fn(async () => ({
			hasChanges: true,
			live: { title: "live" },
			draft: { title: "editor" },
			draftPending: true,
		}));
		const updateContent = vi.fn(async () =>
			entry({ id: "drafty", data: { old_title: "t", new_title: "t" }, _rev: "r2" }),
		);
		const publishContent = vi.fn(async () => {
			throw new Error("must not publish");
		});
		const content = createContentPortSpy({
			listContent,
			getContent,
			compareContent,
			updateContent,
			publishContent,
		});
		const report = await createBackfillRunner().run(copyStep, { locales: ["en"], content });
		expect(report.updated).toBe(1);
		expect(report.published).toBe(0);
		expect(publishContent).not.toHaveBeenCalled();
		expect(report.preservedDrafts).toEqual([{ collection: "posts", id: "drafty", locale: "en" }]);
	});

	it("P-04: no pending draft → update then publish", async () => {
		const listContent = vi.fn(async () => ({
			items: [{ id: "1", data: { old_title: "t" } }],
		}));
		const getContent = vi.fn(async () => entry({ id: "1", data: { old_title: "t" }, _rev: "r1" }));
		const compareContent = vi.fn(async () => ({
			hasChanges: false,
			live: { title: "live" },
			draft: null,
			draftPending: false,
		}));
		const updateContent = vi.fn(async () =>
			entry({ id: "1", data: { old_title: "t", new_title: "t" }, _rev: "r2" }),
		);
		const publishContent = vi.fn(async () =>
			entry({ id: "1", data: {}, _rev: "r3", status: "published" }),
		);
		const content = createContentPortSpy({
			listContent,
			getContent,
			compareContent,
			updateContent,
			publishContent,
		});
		const report = await createBackfillRunner().run(copyStep, { locales: ["en"], content });
		expect(report.updated).toBe(1);
		expect(report.published).toBe(1);
		expect(publishContent).toHaveBeenCalledTimes(1);
		expect(report.preservedDrafts).toEqual([]);
	});

	it("P-04: set across en+fr — draft preserves en, publishes fr", async () => {
		const setStep: BackfillStep = {
			id: "set-flag",
			collection: "posts",
			kind: "set",
			toField: "flag",
			value: "filled",
		};
		const listContent = vi.fn(async (params: { locale?: string }) => {
			if (params.locale === "en") {
				return { items: [{ id: "en1", data: {} }] };
			}
			if (params.locale === "fr") {
				return { items: [{ id: "fr1", data: {} }] };
			}
			return { items: [] };
		});
		const getContent = vi.fn(async ({ id }: { id: string }) => {
			if (id === "en1") return entry({ id, data: {}, _rev: "re", locale: "en" });
			return entry({ id, data: {}, _rev: "rf", locale: "fr" });
		});
		const compareContent = vi.fn(async ({ id }: { id: string }) => ({
			hasChanges: id === "en1",
			live: { title: "live" },
			draft: id === "en1" ? { title: "editor" } : null,
			draftPending: id === "en1",
		}));
		const updateContent = vi.fn(async ({ id, _rev }: { id: string; _rev: string }) =>
			entry({
				id,
				data: { flag: "filled" },
				_rev: `${_rev}-u`,
				locale: id === "en1" ? "en" : "fr",
			}),
		);
		const publishContent = vi.fn(async ({ id, _rev }: { id: string; _rev: string }) =>
			entry({ id, data: {}, _rev: `${_rev}-p`, status: "published" }),
		);
		const content = createContentPortSpy({
			listContent,
			getContent,
			compareContent,
			updateContent,
			publishContent,
		});
		const report = await createBackfillRunner().run(setStep, {
			locales: ["en", "fr"],
			content,
		});
		expect(report.visited).toBe(2);
		expect(report.updated).toBe(2);
		expect(report.published).toBe(1);
		expect(publishContent).toHaveBeenCalledTimes(1);
		expect(publishContent).toHaveBeenCalledWith(expect.objectContaining({ id: "fr1" }));
		expect(publishContent).not.toHaveBeenCalledWith(expect.objectContaining({ id: "en1" }));
		expect(report.preservedDrafts).toEqual([{ collection: "posts", id: "en1", locale: "en" }]);
		expect(updateContent).toHaveBeenCalledWith(
			expect.objectContaining({ id: "en1", data: { flag: "filled" } }),
		);
		expect(updateContent).toHaveBeenCalledWith(
			expect.objectContaining({ id: "fr1", data: { flag: "filled" } }),
		);
	});

	it("P-04: map across en+fr — draft preserves en, publishes fr", async () => {
		const mapStep: BackfillStep = {
			id: "map-title",
			collection: "posts",
			kind: "map",
			map: "lowercase",
			fromField: "title",
			toField: "title",
		};
		const listContent = vi.fn(async (params: { locale?: string }) => {
			if (params.locale === "en") {
				return { items: [{ id: "en1", data: { title: "Hello" } }] };
			}
			if (params.locale === "fr") {
				return { items: [{ id: "fr1", data: { title: "Bonjour" } }] };
			}
			return { items: [] };
		});
		const getContent = vi.fn(async ({ id }: { id: string }) => {
			if (id === "en1") {
				return entry({ id, data: { title: "Hello" }, _rev: "re", locale: "en" });
			}
			return entry({ id, data: { title: "Bonjour" }, _rev: "rf", locale: "fr" });
		});
		const compareContent = vi.fn(async ({ id }: { id: string }) => ({
			hasChanges: id === "en1",
			live: { title: "live" },
			draft: id === "en1" ? { title: "editor" } : null,
			draftPending: id === "en1",
		}));
		const updateContent = vi.fn(
			async ({ id, _rev, data }: { id: string; _rev: string; data?: Record<string, unknown> }) =>
				entry({
					id,
					data: data ?? {},
					_rev: `${_rev}-u`,
					locale: id === "en1" ? "en" : "fr",
				}),
		);
		const publishContent = vi.fn(async ({ id, _rev }: { id: string; _rev: string }) =>
			entry({ id, data: {}, _rev: `${_rev}-p`, status: "published" }),
		);
		const content = createContentPortSpy({
			listContent,
			getContent,
			compareContent,
			updateContent,
			publishContent,
		});
		const report = await createBackfillRunner().run(mapStep, {
			locales: ["en", "fr"],
			content,
		});
		expect(report.visited).toBe(2);
		expect(report.updated).toBe(2);
		expect(report.published).toBe(1);
		expect(publishContent).toHaveBeenCalledTimes(1);
		expect(publishContent).toHaveBeenCalledWith(expect.objectContaining({ id: "fr1" }));
		expect(publishContent).not.toHaveBeenCalledWith(expect.objectContaining({ id: "en1" }));
		expect(report.preservedDrafts).toEqual([{ collection: "posts", id: "en1", locale: "en" }]);
		expect(updateContent).toHaveBeenCalledWith(
			expect.objectContaining({ id: "en1", data: { title: "hello" } }),
		);
		expect(updateContent).toHaveBeenCalledWith(
			expect.objectContaining({ id: "fr1", data: { title: "bonjour" } }),
		);
	});

	it("writes references once per translation group", async () => {
		const refStep: BackfillStep = {
			id: "ref-copy",
			collection: "posts",
			kind: "copy",
			fromField: "author",
			toField: "editor",
			reference: true,
		};
		const listContent = vi.fn(async (params: { locale?: string }) => {
			if (params.locale === "en") {
				return { items: [{ id: "en1", data: {} }] };
			}
			return { items: [{ id: "fr1", data: {} }] };
		});
		const getContent = vi.fn(async ({ id }: { id: string }) =>
			entry({
				id,
				data: {},
				_rev: `r-${id}`,
				locale: id.startsWith("en") ? "en" : "fr",
				translationGroup: "group-1",
				references: {
					author: { children: [{ id: "auth1" }] },
					editor: { children: [] },
				},
			}),
		);
		const updateContent = vi.fn(async ({ id, _rev }: { id: string; _rev: string }) =>
			entry({ id, data: {}, _rev: `${_rev}-u`, translationGroup: "group-1" }),
		);
		const content = createContentPortSpy({ listContent, getContent, updateContent });
		const report = await createBackfillRunner().run(refStep, { locales: ["en", "fr"], content });
		expect(report.visited).toBe(2);
		expect(updateContent).toHaveBeenCalledTimes(1);
		expect(updateContent).toHaveBeenCalledWith(
			expect.objectContaining({
				id: "en1",
				references: { editor: ["auth1"] },
			}),
		);
	});

	it("skips list items with empty id", async () => {
		const listContent = vi.fn(async () => ({
			items: [
				{ id: "", data: { old_title: "x" } },
				{ id: "ok", data: { old_title: "y" } },
			],
		}));
		const getContent = vi.fn(async ({ id }: { id: string }) =>
			entry({ id, data: { old_title: "y" }, _rev: "r" }),
		);
		const content = createContentPortSpy({ listContent, getContent });
		const report = await createBackfillRunner().run(copyStep, { locales: ["en"], content });
		expect(report.visited).toBe(1);
		expect(getContent).toHaveBeenCalledTimes(1);
		expect(getContent).toHaveBeenCalledWith(expect.objectContaining({ id: "ok" }));
	});

	it("counts noop patches as skippedNoop without update", async () => {
		const listContent = vi.fn(async () => ({
			items: [{ id: "1", data: { old_title: "t", new_title: "t" } }],
		}));
		const getContent = vi.fn(async () =>
			entry({ id: "1", data: { old_title: "t", new_title: "t" }, _rev: "r" }),
		);
		const updateContent = vi.fn(async () => {
			throw new Error("must not update");
		});
		const content = createContentPortSpy({ listContent, getContent, updateContent });
		const report = await createBackfillRunner().run(copyStep, { locales: ["en"], content });
		expect(report.visited).toBe(1);
		expect(report.skippedNoop).toBe(1);
		expect(report.updated).toBe(0);
		expect(updateContent).not.toHaveBeenCalled();
	});

	it("does not pass overrideLock by default", async () => {
		const listContent = vi.fn(async () => ({
			items: [{ id: "1", data: { old_title: "t" } }],
		}));
		const getContent = vi.fn(async () => entry({ id: "1", data: { old_title: "t" }, _rev: "r1" }));
		const updateContent = vi.fn(async (params) => {
			expect(params).not.toHaveProperty("overrideLock");
			return entry({ id: "1", data: { old_title: "t", new_title: "t" }, _rev: "r2" });
		});
		const publishContent = vi.fn(async (params) => {
			expect(params).not.toHaveProperty("overrideLock");
			return entry({ id: "1", data: {}, _rev: "r3", status: "published" });
		});
		const content = createContentPortSpy({
			listContent,
			getContent,
			updateContent,
			publishContent,
		});
		await createBackfillRunner().run(copyStep, { locales: ["en"], content });
		expect(updateContent).toHaveBeenCalled();
		expect(publishContent).toHaveBeenCalled();
	});

	it("uses custom mapEntry when kind is custom", async () => {
		const step: BackfillStep = {
			id: "custom",
			collection: "posts",
			kind: "custom",
			module: "./map.js",
			toField: "new_title",
		};
		const listContent = vi.fn(async () => ({
			items: [{ id: "1", data: { old_title: "Hello" } }],
		}));
		const getContent = vi.fn(async () =>
			entry({ id: "1", data: { old_title: "Hello" }, _rev: "r1" }),
		);
		const updateContent = vi.fn(async () =>
			entry({ id: "1", data: { old_title: "Hello", new_title: "HELLO" }, _rev: "r2" }),
		);
		const content = createContentPortSpy({ listContent, getContent, updateContent });
		const loadCustomModule = vi.fn(async () => ({
			mapEntry: (e: ContentEntry) => {
				const v = e.data.old_title;
				if (typeof v !== "string") return null;
				return { data: { new_title: v.toUpperCase() } };
			},
		}));
		const report = await createBackfillRunner().run(step, {
			locales: ["en"],
			content,
			loadCustomModule,
		});
		expect(loadCustomModule).toHaveBeenCalledWith("./map.js");
		expect(report.updated).toBe(1);
		expect(updateContent).toHaveBeenCalledWith(
			expect.objectContaining({ data: { new_title: "HELLO" } }),
		);
	});

	it("renews lock mid-step across many pages while respecting renew interval", async () => {
		let now = 0;
		let lastRenewAt = 0;
		const renewEveryMs = 60_000;
		const pluginRenews: number[] = [];
		const renewLock = vi.fn(async () => {
			if (now - lastRenewAt < renewEveryMs) return;
			pluginRenews.push(now);
			lastRenewAt = now;
		});

		const ids = Array.from({ length: 12 }, (_, i) => `p-${i}`);
		const listContent = vi.fn(async (params: { cursor?: string; limit?: number }) => {
			const start = params.cursor ? Number.parseInt(params.cursor, 10) : 0;
			const limit = params.limit ?? 3;
			const slice = ids.slice(start, start + limit);
			const next = start + limit;
			now += 15_000;
			return {
				items: slice.map((id) => ({ id, data: { old_title: id } })),
				...(next < ids.length ? { nextCursor: String(next) } : {}),
			} satisfies ListContentPage;
		});
		const getContent = vi.fn(async ({ id }: { id: string }) => {
			now += 25_000;
			return entry({ id, data: { old_title: id }, _rev: `r-${id}` });
		});
		const content = createContentPortSpy({ listContent, getContent });

		const report = await createBackfillRunner({ pageSize: 3 }).run(copyStep, {
			locales: ["en"],
			content,
			pageSize: 3,
			renewLock,
		});

		expect(report.visited).toBe(12);
		expect(report.updated).toBe(12);
		// Total elapsed: 4 pages * 15s + 12 entries * 25s = 360s (> 300s TTL)
		expect(now).toBe(360_000);
		// Throttled: renewed multiple times mid-step, far fewer than total pages+entries (16)
		expect(pluginRenews.length).toBeGreaterThanOrEqual(4);
		expect(pluginRenews.length).toBeLessThanOrEqual(6);
		for (let i = 1; i < pluginRenews.length; i++) {
			expect((pluginRenews[i] ?? 0) - (pluginRenews[i - 1] ?? 0)).toBeGreaterThanOrEqual(
				renewEveryMs,
			);
		}
	});

	it("aborts promptly when renewLock rejects mid-step without writing remaining entries", async () => {
		const ids = Array.from({ length: 6 }, (_, i) => `e-${i}`);
		const listContent = vi.fn(async (params: { cursor?: string; limit?: number }) => {
			const start = params.cursor ? Number.parseInt(params.cursor, 10) : 0;
			const limit = params.limit ?? 2;
			const slice = ids.slice(start, start + limit);
			const next = start + limit;
			return {
				items: slice.map((id) => ({ id, data: { old_title: id } })),
				...(next < ids.length ? { nextCursor: String(next) } : {}),
			} satisfies ListContentPage;
		});
		const getContent = vi.fn(async ({ id }: { id: string }) =>
			entry({ id, data: { old_title: id }, _rev: `r-${id}` }),
		);
		const updateContent = vi.fn(async ({ id, _rev }: { id: string; _rev: string }) =>
			entry({ id, data: { old_title: id, new_title: id }, _rev: `${_rev}-u` }),
		);
		const content = createContentPortSpy({ listContent, getContent, updateContent });

		let updatesSeen = 0;
		const renewLock = vi.fn(async () => {
			if (updatesSeen >= 2) {
				throw new Error("Stale fence token rejected");
			}
		});
		updateContent.mockImplementation(async ({ id, _rev }: { id: string; _rev: string }) => {
			updatesSeen += 1;
			return entry({ id, data: { old_title: id, new_title: id }, _rev: `${_rev}-u` });
		});

		await expect(
			createBackfillRunner({ pageSize: 2 }).run(copyStep, {
				locales: ["en"],
				content,
				pageSize: 2,
				renewLock,
			}),
		).rejects.toThrow("Stale fence token rejected");

		expect(updateContent).toHaveBeenCalledTimes(2);
		expect(listContent).toHaveBeenCalledTimes(1);
	});

	it("passes renewLock to custom handlesEnumeration run(ctx) and aborts on failure", async () => {
		const step: BackfillStep = {
			id: "custom-enum",
			collection: "posts",
			kind: "custom",
			module: "./custom-enum.js",
			handlesEnumeration: true,
		};
		const content = createContentPortSpy();
		let calls = 0;
		const renewLock = vi.fn(async () => {
			calls += 1;
			if (calls >= 2) {
				throw new Error("No active lock to renew");
			}
		});
		let afterFailureRan = false;
		const loadCustomModule = vi.fn(async () => ({
			run: async (customCtx: { renewLock?: () => Promise<void> }) => {
				expect(customCtx.renewLock).toBeTypeOf("function");
				await customCtx.renewLock?.();
				await customCtx.renewLock?.();
				afterFailureRan = true;
			},
		}));

		await expect(
			createBackfillRunner().run(step, {
				locales: ["en"],
				content,
				loadCustomModule,
				renewLock,
			}),
		).rejects.toThrow("No active lock to renew");
		expect(afterFailureRan).toBe(false);
	});
});
