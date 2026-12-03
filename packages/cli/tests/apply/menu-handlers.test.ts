import type { MigrationOp } from "@bbtgnn/emdash-schema-kit-core";
import { describe, expect, it } from "vitest";
import { applyOp } from "../../src/apply/idempotent-schema-writer.js";
import { homeItem, mockClient } from "./menu-test-fakes.js";

describe("menu apply handlers", () => {
	it("createMenu present+label drift → PUT label then alreadyHeld items", async () => {
		const { calls, client } = mockClient(async (call) => {
			if (call.method === "GET") {
				return {
					data: {
						success: true,
						data: {
							name: "primary",
							label: "Old Label",
							items: [
								{
									id: "i1",
									parentId: null,
									sortOrder: 0,
									type: "custom",
									label: "Home",
									customUrl: "/",
									referenceId: null,
									referenceCollection: null,
									target: null,
									titleAttr: null,
									cssClasses: null,
								},
							],
						},
					},
					response: new Response(null, { status: 200 }),
				};
			}
			if (call.method === "PUT" && call.path === "/_emdash/api/menus/{name}") {
				return {
					data: { success: true, data: { name: "primary", label: "Primary", items: [] } },
					response: new Response(null, { status: 200 }),
				};
			}
			throw new Error(`unexpected ${call.method} ${call.path}`);
		});
		const op: MigrationOp = {
			op: "createMenu",
			class: "safe",
			menu: { name: "primary", label: "Primary", items: [homeItem] },
		};
		await expect(applyOp(op, client as never)).resolves.toEqual({
			alreadyHeld: false,
			wrote: true,
		});
		expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
			"GET /_emdash/api/menus/{name}",
			"GET /_emdash/api/menus/{name}",
			"PUT /_emdash/api/menus/{name}",
			"GET /_emdash/api/menus/{name}",
		]);
		expect(calls[2]?.body).toEqual({ label: "Primary" });
	});

	it("replaceMenuItems tree match → alreadyHeld", async () => {
		const { calls, client } = mockClient(async (call) => {
			if (call.method === "GET") {
				return {
					data: {
						success: true,
						data: {
							name: "primary",
							label: "Primary",
							items: [
								{
									id: "i1",
									parentId: null,
									sortOrder: 0,
									type: "custom",
									label: "Home",
									customUrl: "/",
									referenceId: null,
									referenceCollection: null,
									target: null,
									titleAttr: null,
									cssClasses: null,
								},
							],
						},
					},
					response: new Response(null, { status: 200 }),
				};
			}
			throw new Error(`unexpected write ${call.method}`);
		});
		const op: MigrationOp = {
			op: "replaceMenuItems",
			class: "safe",
			menuName: "primary",
			items: [homeItem],
		};
		await expect(applyOp(op, client as never)).resolves.toEqual({
			alreadyHeld: true,
			wrote: false,
		});
		expect(calls).toHaveLength(1);
	});

	it("replaceMenuItems mismatch → DELETE roots + POST", async () => {
		let getCount = 0;
		const { calls, client } = mockClient(async (call) => {
			if (call.method === "GET") {
				getCount += 1;
				if (getCount === 1) {
					return {
						data: {
							success: true,
							data: {
								name: "primary",
								label: "Primary",
								items: [
									{
										id: "old",
										parentId: null,
										sortOrder: 0,
										type: "custom",
										label: "Old",
										customUrl: "/old",
										referenceId: null,
										referenceCollection: null,
										target: null,
										titleAttr: null,
										cssClasses: null,
									},
								],
							},
						},
						response: new Response(null, { status: 200 }),
					};
				}
				return {
					data: {
						success: true,
						data: { name: "primary", label: "Primary", items: [] },
					},
					response: new Response(null, { status: 200 }),
				};
			}
			if (call.method === "DELETE") {
				return { data: { success: true }, response: new Response(null, { status: 200 }) };
			}
			if (call.method === "POST" && call.path.endsWith("/items")) {
				return {
					data: {
						success: true,
						data: {
							id: "i1",
							parentId: null,
							sortOrder: 0,
							type: "custom",
							label: "Home",
							customUrl: "/",
						},
					},
					response: new Response(null, { status: 201 }),
				};
			}
			throw new Error(`unexpected ${call.method} ${call.path}`);
		});
		const op: MigrationOp = {
			op: "replaceMenuItems",
			class: "safe",
			menuName: "primary",
			items: [homeItem],
		};
		await expect(applyOp(op, client as never)).resolves.toEqual({
			alreadyHeld: false,
			wrote: true,
		});
		expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
			"GET /_emdash/api/menus/{name}",
			"DELETE /_emdash/api/menus/{name}/items/{id}",
			"POST /_emdash/api/menus/{name}/items",
		]);
	});

	it("deleteMenu present → DELETE; class is destructive", async () => {
		const op: MigrationOp = {
			op: "deleteMenu",
			class: "destructive",
			menuName: "primary",
		};
		expect(op.class).toBe("destructive");

		const { calls, client } = mockClient(async (call) => {
			if (call.method === "GET") {
				return {
					data: {
						success: true,
						data: { name: "primary", label: "Primary", items: [] },
					},
					response: new Response(null, { status: 200 }),
				};
			}
			if (call.method === "DELETE") {
				return { data: { success: true }, response: new Response(null, { status: 200 }) };
			}
			throw new Error(`unexpected ${call.method}`);
		});
		await expect(applyOp(op, client as never)).resolves.toEqual({
			alreadyHeld: false,
			wrote: true,
		});
		expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
			"GET /_emdash/api/menus/{name}",
			"DELETE /_emdash/api/menus/{name}",
		]);
	});

	it("deleteMenu 404 → alreadyHeld", async () => {
		const { client } = mockClient(async (call) => {
			if (call.method === "GET") {
				return { error: { status: 404 }, response: new Response(null, { status: 404 }) };
			}
			throw new Error(`unexpected ${call.method}`);
		});
		const op: MigrationOp = {
			op: "deleteMenu",
			class: "destructive",
			menuName: "gone",
		};
		await expect(applyOp(op, client as never)).resolves.toEqual({
			alreadyHeld: true,
			wrote: false,
		});
	});
});
