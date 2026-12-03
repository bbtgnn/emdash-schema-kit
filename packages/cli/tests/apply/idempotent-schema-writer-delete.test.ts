import type { MigrationOp } from "@bbtgnn/emdash-schema-kit-core";
import { describe, expect, it } from "vitest";
import { applyOp } from "../../src/apply/idempotent-schema-writer.js";
import { deleteCollectionForceWrite } from "../../src/apply/op-write-handlers.js";

type Call = { method: string; path: string; body?: unknown; init?: unknown };

function mockClient(
	handler: (call: Call) => Promise<{ data?: unknown; error?: unknown; response: Response }>,
) {
	const calls: Call[] = [];
	const invoke = async (method: string, path: string, init?: { body?: unknown }) => {
		const call: Call = {
			method,
			path,
			...(init?.body !== undefined ? { body: init.body } : {}),
			...(init !== undefined ? { init } : {}),
		};
		calls.push(call);
		return handler(call);
	};
	return {
		calls,
		client: {
			GET: (path: string, init?: { body?: unknown }) => invoke("GET", path, init),
			POST: (path: string, init?: { body?: unknown }) => invoke("POST", path, init),
			PUT: (path: string, init?: { body?: unknown }) => invoke("PUT", path, init),
			DELETE: (path: string, init?: { body?: unknown }) => invoke("DELETE", path, init),
		},
	};
}

describe("applyOp deletes", () => {
	it("deleteField: GET 404 → alreadyHeld without DELETE", async () => {
		const { calls, client } = mockClient(async (call) => {
			if (call.method === "GET") {
				return { error: { status: 404 }, response: new Response(null, { status: 404 }) };
			}
			throw new Error(`unexpected ${call.method}`);
		});
		const op: MigrationOp = {
			op: "deleteField",
			class: "destructive",
			collectionSlug: "posts",
			fieldSlug: "legacy",
		};
		await expect(applyOp(op, client as never)).resolves.toEqual({
			alreadyHeld: true,
			wrote: false,
		});
		expect(calls.map((c) => c.method)).toEqual(["GET"]);
	});

	it("deleteField: GET exists → DELETE success", async () => {
		const { calls, client } = mockClient(async (call) => {
			if (call.method === "GET") {
				return {
					data: { success: true, data: { slug: "legacy" } },
					response: new Response(null, { status: 200 }),
				};
			}
			if (call.method === "DELETE") {
				return {
					data: { success: true },
					response: new Response(null, { status: 200 }),
				};
			}
			throw new Error(`unexpected ${call.method}`);
		});
		const op: MigrationOp = {
			op: "deleteField",
			class: "destructive",
			collectionSlug: "posts",
			fieldSlug: "legacy",
		};
		await expect(applyOp(op, client as never)).resolves.toEqual({
			alreadyHeld: false,
			wrote: true,
		});
		expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
			"GET /_emdash/api/schema/collections/{slug}/fields/{fieldSlug}",
			"DELETE /_emdash/api/schema/collections/{slug}/fields/{fieldSlug}",
		]);
	});

	it("deleteField: DELETE 404 race → re-GET gone → success", async () => {
		let gets = 0;
		const { client } = mockClient(async (call) => {
			if (call.method === "GET") {
				gets += 1;
				if (gets === 1) {
					return {
						data: { success: true, data: { slug: "legacy" } },
						response: new Response(null, { status: 200 }),
					};
				}
				return { error: { status: 404 }, response: new Response(null, { status: 404 }) };
			}
			if (call.method === "DELETE") {
				return { error: { status: 404 }, response: new Response(null, { status: 404 }) };
			}
			throw new Error(`unexpected ${call.method}`);
		});
		const op: MigrationOp = {
			op: "deleteField",
			class: "destructive",
			collectionSlug: "posts",
			fieldSlug: "legacy",
		};
		await expect(applyOp(op, client as never)).resolves.toEqual({
			alreadyHeld: false,
			wrote: true,
		});
	});

	it("deleteCollection: GET 404 → alreadyHeld", async () => {
		const { calls, client } = mockClient(async (call) => {
			if (call.method === "GET") {
				return { error: { status: 404 }, response: new Response(null, { status: 404 }) };
			}
			throw new Error(`unexpected ${call.method}`);
		});
		const op: MigrationOp = {
			op: "deleteCollection",
			class: "destructive",
			collectionSlug: "legacy_posts",
		};
		await expect(applyOp(op, client as never)).resolves.toEqual({
			alreadyHeld: true,
			wrote: false,
		});
		expect(calls).toHaveLength(1);
	});

	it("deleteCollection: GET exists → DELETE success with force", async () => {
		const { calls, client } = mockClient(async (call) => {
			if (call.method === "GET") {
				return {
					data: { success: true, data: { slug: "legacy_posts" } },
					response: new Response(null, { status: 200 }),
				};
			}
			if (call.method === "DELETE") {
				return {
					data: { success: true },
					response: new Response(null, { status: 204 }),
				};
			}
			throw new Error(`unexpected ${call.method}`);
		});
		const op: MigrationOp = {
			op: "deleteCollection",
			class: "destructive",
			collectionSlug: "legacy_posts",
		};
		await expect(applyOp(op, client as never)).resolves.toEqual({
			alreadyHeld: false,
			wrote: true,
		});
		expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
			"GET /_emdash/api/schema/collections/{slug}",
			"DELETE /_emdash/api/schema/collections/{slug}",
		]);
		const deleteCall = calls.find((c) => c.method === "DELETE");
		expect(deleteCall?.init).toMatchObject({
			params: { query: { force: true } },
		});
	});

	it("deleteCollectionForceWrite always sends force=true", async () => {
		const { calls, client } = mockClient(async (call) => {
			if (call.method === "DELETE") {
				return {
					data: { success: true },
					response: new Response(null, { status: 204 }),
				};
			}
			throw new Error(`unexpected ${call.method}`);
		});
		const op: Extract<MigrationOp, { op: "deleteCollection" }> = {
			op: "deleteCollection",
			class: "destructive",
			collectionSlug: "legacy_posts",
		};
		await deleteCollectionForceWrite(client as never, op);
		expect(calls).toHaveLength(1);
		expect(calls[0]?.init).toMatchObject({
			params: { path: { slug: "legacy_posts" }, query: { force: true } },
		});
	});

	it("still blocks unsupported destructive ops", async () => {
		const client = {
			GET: async () => {
				throw new Error("no");
			},
			DELETE: async () => {
				throw new Error("no");
			},
		};
		const op: MigrationOp = {
			op: "deleteBlockType",
			class: "destructive",
			blockTypeSlug: "hero",
		};
		await expect(applyOp(op, client as never)).rejects.toThrow(/unsupported/);
	});
});
