import type { MigrationOp } from "@bbtgnn/emdash-schema-kit-core";
import { describe, expect, it } from "vitest";
import { ensureMenu } from "../../src/apply/menu-apply.js";
import { homeItem, mockClient } from "./menu-test-fakes.js";

describe("MenuApply", () => {
	it("ensureMenu absent → POST menu + item tree", async () => {
		const { calls, client } = mockClient(async (call) => {
			if (call.method === "GET" && call.path === "/_emdash/api/menus/{name}") {
				return { error: { status: 404 }, response: new Response(null, { status: 404 }) };
			}
			if (call.method === "POST" && call.path === "/_emdash/api/menus") {
				return {
					data: {
						success: true,
						data: { name: "primary", label: "Primary", items: [] },
					},
					response: new Response(null, { status: 201 }),
				};
			}
			if (call.method === "POST" && call.path === "/_emdash/api/menus/{name}/items") {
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
			op: "createMenu",
			class: "safe",
			menu: { name: "primary", label: "Primary", items: [homeItem] },
		};
		await expect(ensureMenu(op.menu, { client: client as never }, op)).resolves.toEqual({
			alreadyHeld: false,
			wrote: true,
		});
		expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
			"GET /_emdash/api/menus/{name}",
			"POST /_emdash/api/menus",
			"POST /_emdash/api/menus/{name}/items",
		]);
	});

	it("ensureMenu present+matching → alreadyHeld (label∩items)", async () => {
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
			throw new Error(`unexpected ${call.method}`);
		});
		const op: MigrationOp = {
			op: "createMenu",
			class: "safe",
			menu: { name: "primary", label: "Primary", items: [homeItem] },
		};
		await expect(ensureMenu(op.menu, { client: client as never }, op)).resolves.toEqual({
			alreadyHeld: true,
			wrote: false,
		});
		expect(calls.every((c) => c.method === "GET")).toBe(true);
	});
});
