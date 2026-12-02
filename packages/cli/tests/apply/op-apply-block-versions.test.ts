import type { MigrationOp } from "@bbtgnn/emdash-schema-kit-core";
import { describe, expect, it } from "vitest";
import { applyOp } from "../../src/apply/idempotent-schema-writer.js";

type CreateBlockTypeOp = Extract<MigrationOp, { op: "createBlockType" }>;
type NormalizedField = CreateBlockTypeOp["blockType"]["versions"][number]["fields"][number];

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

const heroLive = {
	slug: "hero",
	label: "Hero",
	currentVersion: 1,
	versions: [
		{
			version: 1,
			active: true,
			fingerprint: "fp-v1",
			fields: [{ slug: "heading", label: "Heading", type: "string" }],
		},
	],
};

describe("applyOp block versions (B1)", () => {
	it("createBlockTypeVersion PUTs breaking:true with active fingerprint", async () => {
		const { calls, client } = mockClient(async (call) => {
			if (call.method === "GET") {
				return {
					data: { success: true, data: { item: heroLive } },
					response: new Response(null, { status: 200 }),
				};
			}
			return {
				data: {
					success: true,
					data: {
						item: {
							...heroLive,
							versions: [
								...heroLive.versions,
								{
									version: 2,
									active: false,
									fingerprint: "fp-v2",
									fields: [
										{ slug: "heading", label: "Heading", type: "string" },
										{ slug: "sub", label: "Sub", type: "string" },
									],
								},
							],
						},
					},
				},
				response: new Response(null, { status: 200 }),
			};
		});

		const op: MigrationOp = {
			op: "createBlockTypeVersion",
			class: "safe",
			blockTypeSlug: "hero",
			version: 2,
			fields: [field({ slug: "heading", label: "Heading" }), field({ slug: "sub", label: "Sub" })],
		};
		const result = await applyOp(op, client as never);
		expect(result).toEqual({ alreadyHeld: false, wrote: true });
		expect(calls[1]).toMatchObject({
			method: "PUT",
			path: "/_emdash/api/schema/block-types/{slug}",
			body: {
				expectedFingerprint: "fp-v1",
				breaking: true,
			},
		});
		const createBody = calls[1]?.body as { fields: unknown[] } | undefined;
		expect(createBody?.fields).toHaveLength(2);
	});

	it("createBlockTypeVersion alreadyHeld when version exists with equivalent fields", async () => {
		const { calls, client } = mockClient(async () => ({
			data: {
				success: true,
				data: {
					item: {
						...heroLive,
						versions: [
							...heroLive.versions,
							{
								version: 2,
								active: false,
								fingerprint: "fp-v2",
								fields: [
									{ slug: "heading", label: "Heading", type: "string" },
									{ slug: "sub", label: "Sub", type: "string" },
								],
							},
						],
					},
				},
			},
			response: new Response(null, { status: 200 }),
		}));

		const op: MigrationOp = {
			op: "createBlockTypeVersion",
			class: "safe",
			blockTypeSlug: "hero",
			version: 2,
			fields: [field({ slug: "heading", label: "Heading" }), field({ slug: "sub", label: "Sub" })],
		};
		await expect(applyOp(op, client as never)).resolves.toEqual({
			alreadyHeld: true,
			wrote: false,
		});
		expect(calls.every((c) => c.method === "GET")).toBe(true);
	});

	it("createBlockTypeVersion throws when version exists with different fields", async () => {
		const { client } = mockClient(async () => ({
			data: {
				success: true,
				data: {
					item: {
						...heroLive,
						versions: [
							...heroLive.versions,
							{
								version: 2,
								fields: [{ slug: "other", label: "Other", type: "string" }],
							},
						],
					},
				},
			},
			response: new Response(null, { status: 200 }),
		}));

		const op: MigrationOp = {
			op: "createBlockTypeVersion",
			class: "safe",
			blockTypeSlug: "hero",
			version: 2,
			fields: [field({ slug: "sub", label: "Sub" })],
		};
		await expect(applyOp(op, client as never)).rejects.toThrow(/different fields/);
	});

	it("activateBlockTypeVersion POSTs with current active fingerprint", async () => {
		const { calls, client } = mockClient(async (call) => {
			if (call.method === "GET") {
				return {
					data: {
						success: true,
						data: {
							item: {
								...heroLive,
								versions: [
									...heroLive.versions,
									{ version: 2, active: false, fingerprint: "fp-v2", fields: [] },
								],
							},
						},
					},
					response: new Response(null, { status: 200 }),
				};
			}
			return {
				data: {
					success: true,
					data: { item: { ...heroLive, currentVersion: 2 } },
				},
				response: new Response(null, { status: 200 }),
			};
		});

		const op: MigrationOp = {
			op: "activateBlockTypeVersion",
			class: "safe",
			blockTypeSlug: "hero",
			version: 2,
		};
		const result = await applyOp(op, client as never);
		expect(result).toEqual({ alreadyHeld: false, wrote: true });
		expect(calls[1]).toMatchObject({
			method: "POST",
			path: "/_emdash/api/schema/block-types/{slug}/versions/{version}/activate",
			body: { expectedFingerprint: "fp-v1" },
		});
	});

	it("activateBlockTypeVersion alreadyHeld when currentVersion matches", async () => {
		const { calls, client } = mockClient(async () => ({
			data: {
				success: true,
				data: {
					item: {
						...heroLive,
						currentVersion: 2,
						versions: [{ version: 2, active: true, fingerprint: "fp" }],
					},
				},
			},
			response: new Response(null, { status: 200 }),
		}));

		const op: MigrationOp = {
			op: "activateBlockTypeVersion",
			class: "safe",
			blockTypeSlug: "hero",
			version: 2,
		};
		await expect(applyOp(op, client as never)).resolves.toEqual({
			alreadyHeld: true,
			wrote: false,
		});
		expect(calls.map((c) => c.method)).toEqual(["GET"]);
	});

	it("activate throws when fingerprint missing", async () => {
		const { client } = mockClient(async () => ({
			data: {
				success: true,
				data: {
					item: {
						slug: "hero",
						currentVersion: 1,
						versions: [{ version: 1, active: true }, { version: 2 }],
					},
				},
			},
			response: new Response(null, { status: 200 }),
		}));

		const op: MigrationOp = {
			op: "activateBlockTypeVersion",
			class: "safe",
			blockTypeSlug: "hero",
			version: 2,
		};
		await expect(applyOp(op, client as never)).rejects.toThrow(/fingerprint/);
	});

	it("compatibleUpdateBlockType PUTs fields without breaking", async () => {
		const { calls, client } = mockClient(async (call) => {
			if (call.method === "GET") {
				return {
					data: { success: true, data: { item: heroLive } },
					response: new Response(null, { status: 200 }),
				};
			}
			return {
				data: { success: true, data: { item: heroLive } },
				response: new Response(null, { status: 200 }),
			};
		});

		const op: MigrationOp = {
			op: "compatibleUpdateBlockType",
			class: "safe",
			blockTypeSlug: "hero",
			patch: {
				versions: [
					{
						version: 1,
						fields: [
							field({ slug: "heading", label: "Heading" }),
							field({ slug: "eyebrow", label: "Eyebrow" }),
						],
					},
				],
			},
		};
		const result = await applyOp(op, client as never);
		expect(result).toEqual({ alreadyHeld: false, wrote: true });
		expect(calls[1]?.body).toMatchObject({
			expectedFingerprint: "fp-v1",
		});
		expect(calls[1]?.body).not.toHaveProperty("breaking");
		const amendBody = calls[1]?.body as { fields: unknown[] } | undefined;
		expect(amendBody?.fields).toHaveLength(2);
	});

	it("compatibleUpdateBlockType alreadyHeld uses field shape compare (ignores kit defaults)", async () => {
		const { calls, client } = mockClient(async () => ({
			data: {
				success: true,
				data: {
					item: {
						...heroLive,
						label: "Hero",
						// Live API omits kit defaults (required/unique/etc.); full fieldBody would not match.
						versions: [
							{
								version: 1,
								active: true,
								fingerprint: "fp-v1",
								fields: [{ slug: "heading", label: "Heading", type: "string" }],
							},
						],
					},
				},
			},
			response: new Response(null, { status: 200 }),
		}));

		const op: MigrationOp = {
			op: "compatibleUpdateBlockType",
			class: "safe",
			blockTypeSlug: "hero",
			patch: {
				label: "Hero",
				versions: [
					{
						version: 1,
						fields: [field({ slug: "heading", label: "Heading" })],
					},
				],
			},
		};
		await expect(applyOp(op, client as never)).resolves.toEqual({
			alreadyHeld: true,
			wrote: false,
		});
		expect(calls.every((c) => c.method === "GET")).toBe(true);
	});

	it("activate fails closed when success response omits currentVersion", async () => {
		const { client } = mockClient(async (call) => {
			if (call.method === "GET") {
				return {
					data: {
						success: true,
						data: {
							item: {
								...heroLive,
								versions: [
									...heroLive.versions,
									{ version: 2, active: false, fingerprint: "fp-v2", fields: [] },
								],
							},
						},
					},
					response: new Response(null, { status: 200 }),
				};
			}
			return {
				data: {
					success: true,
					data: { item: { ...heroLive, versions: heroLive.versions } },
				},
				response: new Response(null, { status: 200 }),
			};
		});

		const op: MigrationOp = {
			op: "activateBlockTypeVersion",
			class: "safe",
			blockTypeSlug: "hero",
			version: 2,
		};
		await expect(applyOp(op, client as never)).rejects.toThrow(
			/omitted or mismatched currentVersion/,
		);
	});
});
