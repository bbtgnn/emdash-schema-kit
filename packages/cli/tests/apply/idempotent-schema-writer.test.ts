import type { MigrationOp } from "@bbtgnn/emdash-schema-kit-core";
import { describe, expect, it, vi } from "vitest";
import { applyOp } from "../../src/apply/idempotent-schema-writer.js";

type CreateCollectionOp = Extract<MigrationOp, { op: "createCollection" }>;
type CreateFieldOp = Extract<MigrationOp, { op: "createField" }>;
type NormalizedCollection = CreateCollectionOp["collection"];
type NormalizedField = CreateFieldOp["field"];

function field(
	partial: Partial<NormalizedField> & Pick<NormalizedField, "slug" | "label">,
): NormalizedField {
	return {
		type: "string",
		required: false,
		unique: false,
		searchable: true,
		indexed: false,
		translatable: true,
		sortOrder: 0,
		defaultValue: null,
		validation: null,
		options: null,
		widget: null,
		...partial,
	};
}

function collection(
	partial: Partial<NormalizedCollection> & Pick<NormalizedCollection, "slug" | "label">,
): NormalizedCollection {
	return {
		labelSingular: null,
		description: null,
		icon: null,
		supports: ["drafts"],
		routable: false,
		urlPattern: null,
		hidden: false,
		group: null,
		sortOrder: null,
		titleField: null,
		dateField: null,
		commentsEnabled: null,
		editLocking: true,
		admin: null,
		fields: [],
		...partial,
	};
}

type Call = { method: string; path: string; body?: unknown };

function mockClient(
	handler: (call: Call) => Promise<{ data?: unknown; error?: unknown; response: Response }>,
) {
	const calls: Call[] = [];
	const invoke = async (method: string, path: string, init?: { body?: unknown }) => {
		const call: Call = { method, path, ...(init?.body !== undefined ? { body: init.body } : {}) };
		calls.push(call);
		return handler(call);
	};
	return {
		calls,
		client: {
			GET: (path: string) => invoke("GET", path),
			POST: (path: string, init?: { body?: unknown }) => invoke("POST", path, init),
			PUT: (path: string, init?: { body?: unknown }) => invoke("PUT", path, init),
		},
	};
}

describe("applyOp", () => {
	it("skips createCollection when GET shows it already exists", async () => {
		const { calls, client } = mockClient(async (call) => {
			if (call.method === "GET") {
				return {
					data: { success: true, data: { slug: "posts", label: "Posts" } },
					response: new Response(null, { status: 200 }),
				};
			}
			throw new Error(`unexpected ${call.method} ${call.path}`);
		});

		const op: MigrationOp = {
			op: "createCollection",
			class: "safe",
			collection: collection({ slug: "posts", label: "Posts" }),
		};
		const result = await applyOp(op, client as never);
		expect(result).toEqual({ alreadyHeld: true, wrote: false });
		expect(calls.map((c) => c.method)).toEqual(["GET"]);
	});

	it("POSTs createCollection when missing", async () => {
		const { calls, client } = mockClient(async (call) => {
			if (call.method === "GET") {
				return { error: { status: 404 }, response: new Response(null, { status: 404 }) };
			}
			return {
				data: { success: true, data: { item: { slug: "posts" } } },
				response: new Response(null, { status: 201 }),
			};
		});

		const op: MigrationOp = {
			op: "createCollection",
			class: "safe",
			collection: collection({ slug: "posts", label: "Posts", supports: ["drafts", "seo"] }),
		};
		const result = await applyOp(op, client as never);
		expect(result).toEqual({ alreadyHeld: false, wrote: true });
		expect(calls[1]).toMatchObject({
			method: "POST",
			path: "/_emdash/api/schema/collections",
		});
		expect(calls[1]?.body).toMatchObject({
			slug: "posts",
			label: "Posts",
			hasSeo: true,
		});
	});

	it("POSTs nested createCollection fields after the parent collection", async () => {
		const { calls, client } = mockClient(async (call) => {
			if (call.method === "GET") {
				return { error: { status: 404 }, response: new Response(null, { status: 404 }) };
			}
			return {
				data: { success: true, data: { item: { slug: "posts" } } },
				response: new Response(null, { status: 201 }),
			};
		});

		const op: MigrationOp = {
			op: "createCollection",
			class: "safe",
			collection: collection({
				slug: "posts",
				label: "Posts",
				fields: [field({ slug: "title", label: "Title", required: true })],
			}),
		};
		const result = await applyOp(op, client as never);
		expect(result).toEqual({ alreadyHeld: false, wrote: true });
		expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
			"GET /_emdash/api/schema/collections/{slug}",
			"POST /_emdash/api/schema/collections",
			"GET /_emdash/api/schema/collections/{slug}/fields/{fieldSlug}",
			"POST /_emdash/api/schema/collections/{slug}/fields",
		]);
	});

	it("skips updateCollection write when patch already held", async () => {
		const { calls, client } = mockClient(async (call) => {
			if (call.method === "GET") {
				return {
					data: {
						success: true,
						data: { slug: "posts", label: "Articles", description: "x" },
					},
					response: new Response(null, { status: 200 }),
				};
			}
			throw new Error("unexpected write");
		});

		const op: MigrationOp = {
			op: "updateCollection",
			class: "safe",
			collectionSlug: "posts",
			patch: { label: "Articles" },
		};
		const result = await applyOp(op, client as never);
		expect(result).toEqual({ alreadyHeld: true, wrote: false });
		expect(calls).toHaveLength(1);
	});

	it("creates field when missing and skips when present", async () => {
		const getMissing = mockClient(async (call) => {
			if (call.method === "GET") {
				return { error: { status: 404 }, response: new Response(null, { status: 404 }) };
			}
			return {
				data: { success: true },
				response: new Response(null, { status: 201 }),
			};
		});
		const createOp: MigrationOp = {
			op: "createField",
			class: "safe",
			collectionSlug: "posts",
			field: field({ slug: "title", label: "Title", required: true }),
		};
		await expect(applyOp(createOp, getMissing.client as never)).resolves.toEqual({
			alreadyHeld: false,
			wrote: true,
		});
		expect(getMissing.calls.some((c) => c.method === "POST")).toBe(true);

		const getPresent = mockClient(async () => ({
			data: { success: true, data: { slug: "title", label: "Title", type: "string" } },
			response: new Response(null, { status: 200 }),
		}));
		await expect(applyOp(createOp, getPresent.client as never)).resolves.toEqual({
			alreadyHeld: true,
			wrote: false,
		});
		expect(getPresent.calls.every((c) => c.method === "GET")).toBe(true);
	});

	it("does not call REST for createRelation", async () => {
		const spy = vi.fn();
		const client = {
			GET: spy,
			POST: spy,
			PUT: spy,
		};
		const op: MigrationOp = {
			op: "createRelation",
			class: "safe",
			relation: {
				slug: "post_author",
				parentCollection: "authors",
				childCollection: "posts",
				parentLabel: "Authors",
				parentLabelSingular: "Author",
				childLabel: "Posts",
				childLabelSingular: "Post",
				maxChildrenPerParent: null,
				maxParentsPerChild: null,
			},
		};
		const result = await applyOp(op, client as never);
		expect(result).toEqual({ skipped: true, reason: "createRelation has no public REST" });
		expect(spy).not.toHaveBeenCalled();
	});
});
