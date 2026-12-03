import { createPluginTestHost, type PluginTestHost } from "@emdash-cms/plugin-test";
import { afterEach, describe, expect, it } from "vitest";

let host: PluginTestHost | undefined;

afterEach(async () => {
	await host?.dispose();
	host = undefined;
});

describe("drift route", () => {
	it("reports equal when the submitted checksum matches live", async () => {
		host = await createPluginTestHost();
		await host.createCollection({
			slug: "posts",
			label: "Posts",
			fields: [{ slug: "title", label: "Title", type: "string" }],
		});

		const probe = await host.invokeRoute("drift", { checksum: "sha256:deadbeef" });
		expect(probe).toMatchObject({
			ok: true,
			equal: false,
			scope: "collections",
		});
		const liveChecksum = (probe as { liveChecksum: string }).liveChecksum;
		expect(liveChecksum).toMatch(/^sha256:[0-9a-f]{64}$/);

		const match = await host.invokeRoute("drift", { checksum: liveChecksum });
		expect(match).toMatchObject({
			ok: true,
			equal: true,
			liveChecksum,
			submittedChecksum: liveChecksum,
		});
	});

	it("reports equal when a submitted snapshot body matches liveNormalized", async () => {
		host = await createPluginTestHost();
		await host.createCollection({
			slug: "pages",
			label: "Pages",
			fields: [{ slug: "title", label: "Title", type: "string" }],
		});

		const probe = await host.invokeRoute("drift", { checksum: "nope" });
		const liveNormalized = (probe as { liveNormalized: unknown }).liveNormalized;

		const match = await host.invokeRoute("drift", { snapshot: liveNormalized });
		expect(match).toMatchObject({
			ok: true,
			equal: true,
		});
	});

	describe("properties ctx.schema cannot observe", () => {
		type SnapshotCollection = Record<string, unknown> & { slug: string; fields: unknown[] };

		async function liveCollections(h: PluginTestHost): Promise<SnapshotCollection[]> {
			const probe = await h.invokeRoute("drift", { checksum: "probe" });
			return (probe as { liveNormalized: { collections: SnapshotCollection[] } }).liveNormalized
				.collections;
		}

		it("does not report drift for non-default icon/group/sortOrder/admin/editLocking/commentsEnabled", async () => {
			host = await createPluginTestHost();
			await host.createCollection({
				slug: "posts",
				label: "Posts",
				icon: "file-text",
				group: "Content",
				sortOrder: 10,
				editLocking: false,
				commentsEnabled: true,
				admin: { listColumns: ["title"], quickCreate: false },
				fields: [{ slug: "title", label: "Title", type: "string" }],
			});
			await host.createCollection({
				slug: "pages",
				label: "Pages",
				icon: "layout",
				group: "Content",
				sortOrder: 20,
				fields: [{ slug: "title", label: "Title", type: "string" }],
			});

			const live = await liveCollections(host);
			const submitted = live.map((col) => ({
				...col,
				icon: col.slug === "posts" ? "file-text" : "layout",
				group: "Content",
				sortOrder: col.slug === "posts" ? 10 : 20,
				commentsEnabled: col.slug === "posts" ? true : null,
				editLocking: col.slug !== "posts",
				admin:
					col.slug === "posts"
						? { listColumns: ["title"], quickCreate: false }
						: { listColumns: [], quickCreate: true },
			}));

			const result = await host.invokeRoute("drift", {
				snapshot: { collections: submitted, blockTypes: [], relations: [], menus: [] },
			});
			expect(result).toMatchObject({ ok: true, equal: true, scope: "collections" });
			const body = result as { liveChecksum: string; submittedChecksum: string };
			expect(body.submittedChecksum).toBe(body.liveChecksum);
		});

		it("ignores block types and relations the plugin cannot observe", async () => {
			host = await createPluginTestHost();
			await host.createCollection({
				slug: "posts",
				label: "Posts",
				fields: [{ slug: "title", label: "Title", type: "string" }],
			});
			const live = await liveCollections(host);

			const result = await host.invokeRoute("drift", {
				snapshot: {
					collections: live,
					blockTypes: [
						{
							slug: "hero",
							label: "Hero",
							description: null,
							icon: null,
							category: null,
							currentVersion: 1,
							versions: [],
						},
					],
					relations: [
						{
							slug: "posts-self",
							parentCollection: "posts",
							childCollection: "posts",
							parentLabel: "Posts",
							parentLabelSingular: null,
							childLabel: "Posts",
							childLabelSingular: null,
							maxChildrenPerParent: null,
							maxParentsPerChild: null,
						},
					],
				},
			});
			expect(result).toMatchObject({ ok: true, equal: true });
		});

		it("ignores submitted menus outside COLLECTIONS_DRIFT_SCOPE", async () => {
			host = await createPluginTestHost();
			await host.createCollection({
				slug: "posts",
				label: "Posts",
				fields: [{ slug: "title", label: "Title", type: "string" }],
			});
			const live = await liveCollections(host);

			const result = await host.invokeRoute("drift", {
				snapshot: {
					collections: live,
					blockTypes: [],
					relations: [],
					menus: [{ name: "main", label: "Main", items: [] }],
				},
			});
			expect(result).toMatchObject({ ok: true, equal: true, scope: "collections" });
		});

		it("still reports drift for an observable collection difference", async () => {
			host = await createPluginTestHost();
			await host.createCollection({
				slug: "posts",
				label: "Posts",
				icon: "file-text",
				sortOrder: 10,
				fields: [{ slug: "title", label: "Title", type: "string" }],
			});
			const live = await liveCollections(host);

			const result = await host.invokeRoute("drift", {
				snapshot: {
					collections: live.map((col) => ({
						...col,
						icon: "file-text",
						sortOrder: 10,
						label: "Articles",
					})),
					blockTypes: [],
					relations: [],
					menus: [],
				},
			});
			expect(result).toMatchObject({ ok: true, equal: false });
		});

		it("still reports drift for an observable field difference", async () => {
			host = await createPluginTestHost();
			await host.createCollection({
				slug: "posts",
				label: "Posts",
				sortOrder: 10,
				fields: [{ slug: "title", label: "Title", type: "string" }],
			});
			const live = await liveCollections(host);

			const result = await host.invokeRoute("drift", {
				snapshot: {
					collections: live.map((col) => ({
						...col,
						sortOrder: 10,
						fields: (col.fields as Array<Record<string, unknown>>).map((f) => ({
							...f,
							required: true,
						})),
					})),
					blockTypes: [],
					relations: [],
					menus: [],
				},
			});
			expect(result).toMatchObject({ ok: true, equal: false });
		});

		it("still reports drift when a collection is missing from live", async () => {
			host = await createPluginTestHost();
			await host.createCollection({
				slug: "posts",
				label: "Posts",
				fields: [{ slug: "title", label: "Title", type: "string" }],
			});
			const live = await liveCollections(host);

			const result = await host.invokeRoute("drift", {
				snapshot: {
					collections: [
						...live,
						{ ...live[0], slug: "extra", label: "Extra", sortOrder: 30, icon: "star" },
					],
					blockTypes: [],
					relations: [],
					menus: [],
				},
			});
			expect(result).toMatchObject({ ok: true, equal: false });
		});
	});
});
