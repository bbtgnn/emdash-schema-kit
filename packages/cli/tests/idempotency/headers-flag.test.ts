import type { BackfillStep, MigrationOp } from "@emdash-schema-kit/core";
import { describe, expect, it, vi } from "vitest";
import { applyOp } from "../../src/apply/op-apply.js";
import { processEntry, emptyReport } from "../../src/backfill/process-entry.js";
import type { BackfillContentClient, BackfillCtx } from "../../src/backfill/types.js";
import type { ContentEntry } from "../../src/content/get-content.js";
import { publishContent } from "../../src/content/publish-content.js";
import { updateContent } from "../../src/content/update-content.js";
import { generateIdempotencyKey } from "../../src/idempotency/generate-key.js";
import { idempotencyHeaders } from "../../src/idempotency/headers.js";
import { resolveIdempotencyEnabled } from "../../src/idempotency/resolve.js";

describe("resolveIdempotencyEnabled", () => {
	it("defaults to false", () => {
		expect(resolveIdempotencyEnabled({ env: {} })).toBe(false);
		expect(resolveIdempotencyEnabled()).toBe(false);
	});

	it("is true when idempotencyKeys option is true", () => {
		expect(resolveIdempotencyEnabled({ idempotencyKeys: true, env: {} })).toBe(true);
	});

	it("is true when env is 1 or true", () => {
		expect(
			resolveIdempotencyEnabled({ env: { EMDASH_SCHEMA_KIT_IDEMPOTENCY: "1" } }),
		).toBe(true);
		expect(
			resolveIdempotencyEnabled({ env: { EMDASH_SCHEMA_KIT_IDEMPOTENCY: "true" } }),
		).toBe(true);
		expect(
			resolveIdempotencyEnabled({ env: { EMDASH_SCHEMA_KIT_IDEMPOTENCY: "TRUE" } }),
		).toBe(true);
	});

	it("is false when option is false and env unset", () => {
		expect(resolveIdempotencyEnabled({ idempotencyKeys: false, env: {} })).toBe(false);
	});

	it("ignores other env values", () => {
		expect(
			resolveIdempotencyEnabled({ env: { EMDASH_SCHEMA_KIT_IDEMPOTENCY: "yes" } }),
		).toBe(false);
	});
});

describe("idempotencyHeaders", () => {
	it("returns undefined when disabled or key missing", () => {
		expect(idempotencyHeaders("k", false)).toBeUndefined();
		expect(idempotencyHeaders(undefined, true)).toBeUndefined();
	});

	it("returns Idempotency-Key when enabled and key set", () => {
		expect(idempotencyHeaders("skv1:a:0:content.update:e:en", true)).toEqual({
			"Idempotency-Key": "skv1:a:0:content.update:e:en",
		});
	});
});

function entryOk(id: string, rev: string): ContentEntry {
	return {
		id,
		status: "published",
		data: {},
		_rev: rev,
		locale: "en",
		translationGroup: id,
	};
}

function contentClientMock(captured: { headers?: Record<string, string> }[]) {
	return {
		PUT: vi.fn(async (_path: string, init?: { headers?: Record<string, string> }) => {
			captured.push({ headers: init?.headers });
			return {
				data: { item: { id: "1", status: "draft", data: {}, _rev: "r2" }, _rev: "r2" },
				response: new Response(null, { status: 200 }),
			};
		}),
		POST: vi.fn(async (_path: string, init?: { headers?: Record<string, string> }) => {
			captured.push({ headers: init?.headers });
			return {
				data: {
					item: { id: "1", status: "published", data: {}, _rev: "r3" },
					_rev: "r3",
				},
				response: new Response(null, { status: 200 }),
			};
		}),
	};
}

describe("updateContent / publishContent Idempotency-Key header", () => {
	it("omits headers when idempotencyKey is unset", async () => {
		const captured: { headers?: Record<string, string> }[] = [];
		const client = contentClientMock(captured);

		await updateContent(client as never, {
			collection: "posts",
			id: "1",
			_rev: "r1",
			data: { title: "a" },
		});
		await publishContent(client as never, {
			collection: "posts",
			id: "1",
			_rev: "r2",
		});

		expect(captured).toHaveLength(2);
		expect(captured[0]?.headers).toBeUndefined();
		expect(captured[1]?.headers).toBeUndefined();
	});

	it("attaches Idempotency-Key when set, same on replay", async () => {
		const key = "skv1:mig:0:content.update:1:en";
		const captured: { headers?: Record<string, string> }[] = [];
		const client = contentClientMock(captured);

		await updateContent(client as never, {
			collection: "posts",
			id: "1",
			_rev: "r1",
			data: { title: "a" },
			idempotencyKey: key,
		});
		await updateContent(client as never, {
			collection: "posts",
			id: "1",
			_rev: "r1",
			data: { title: "a" },
			idempotencyKey: key,
		});

		expect(captured[0]?.headers).toEqual({ "Idempotency-Key": key });
		expect(captured[1]?.headers).toEqual({ "Idempotency-Key": key });
		expect(captured[0]?.headers?.["Idempotency-Key"]).toBe(
			captured[1]?.headers?.["Idempotency-Key"],
		);

		const pubKey = "skv1:mig:0:content.publish:1:en";
		await publishContent(client as never, {
			collection: "posts",
			id: "1",
			_rev: "r2",
			idempotencyKey: pubKey,
		});
		expect(captured[2]?.headers).toEqual({ "Idempotency-Key": pubKey });
	});
});

function makeContent(overrides: Partial<BackfillContentClient> = {}): BackfillContentClient {
	return {
		listContent: vi.fn(async () => ({ items: [] })),
		getContent: vi.fn(async ({ id }) => entryOk(id, "r0")),
		updateContent: vi.fn(async ({ id, _rev }) => entryOk(id, `${_rev}-u`)),
		publishContent: vi.fn(async ({ id, _rev }) => ({
			...entryOk(id, `${_rev}-p`),
			status: "published" as const,
		})),
		compareContent: vi.fn(async () => ({
			hasChanges: false,
			live: { status: "published" },
			draft: null,
			draftPending: false,
		})),
		listTranslations: vi.fn(async ({ id }) => ({
			translationGroup: id,
			translations: [{ id, locale: "en", slug: null, status: "published" }],
		})),
		...overrides,
	};
}

const copyStep: BackfillStep = {
	id: "copy-title",
	collection: "posts",
	kind: "copy",
	fromField: "old_title",
	toField: "new_title",
};

describe("processEntry idempotency stub", () => {
	it("passes stable keys when enabled + checkpointKey", async () => {
		const getContent = vi.fn(async () => ({
			...entryOk("e1", "r1"),
			data: { old_title: "x" },
		}));
		const updateContentFn = vi.fn(async ({ id, _rev }: { id: string; _rev: string }) => ({
			...entryOk(id, `${_rev}-u`),
			data: { old_title: "x", new_title: "x" },
		}));
		const publishContentFn = vi.fn(async ({ id, _rev }: { id: string; _rev: string }) => ({
			...entryOk(id, `${_rev}-p`),
			status: "published" as const,
		}));
		const content = makeContent({
			getContent,
			updateContent: updateContentFn,
			publishContent: publishContentFn,
		});
		const ctx: BackfillCtx = {
			locales: ["en"],
			content,
			idempotencyEnabled: true,
			checkpointKey: { migrationId: "mig_b3", stepIndex: 1_000_000 },
		};
		const report = emptyReport(copyStep.id);
		await processEntry(copyStep, "e1", "en", ctx, report, new Set());

		const expectedUpdate = generateIdempotencyKey({
			migrationId: "mig_b3",
			stepIndex: 1_000_000,
			op: "content.update",
			entryId: "e1",
			locale: "en",
		});
		const expectedPublish = generateIdempotencyKey({
			migrationId: "mig_b3",
			stepIndex: 1_000_000,
			op: "content.publish",
			entryId: "e1",
			locale: "en",
		});
		expect(updateContentFn).toHaveBeenCalledWith(
			expect.objectContaining({ idempotencyKey: expectedUpdate }),
		);
		expect(publishContentFn).toHaveBeenCalledWith(
			expect.objectContaining({ idempotencyKey: expectedPublish }),
		);
		expect(expectedUpdate).not.toBe(expectedPublish);
	});

	it("omits idempotencyKey when flag is off", async () => {
		const getContent = vi.fn(async () => ({
			...entryOk("e1", "r1"),
			data: { old_title: "x" },
		}));
		const updateContentFn = vi.fn(async ({ id, _rev }: { id: string; _rev: string }) => ({
			...entryOk(id, `${_rev}-u`),
			data: { old_title: "x", new_title: "x" },
		}));
		const publishContentFn = vi.fn(async ({ id, _rev }: { id: string; _rev: string }) => ({
			...entryOk(id, `${_rev}-p`),
			status: "published" as const,
		}));
		const content = makeContent({
			getContent,
			updateContent: updateContentFn,
			publishContent: publishContentFn,
		});
		const report = emptyReport(copyStep.id);
		await processEntry(
			copyStep,
			"e1",
			"en",
			{
				locales: ["en"],
				content,
				idempotencyEnabled: false,
				checkpointKey: { migrationId: "mig_b3", stepIndex: 1_000_000 },
			},
			report,
			new Set(),
		);

		expect(updateContentFn.mock.calls[0]?.[0]).not.toHaveProperty("idempotencyKey");
		expect(publishContentFn.mock.calls[0]?.[0]).not.toHaveProperty("idempotencyKey");
	});

	it("omits idempotencyKey when checkpointKey is missing even if enabled", async () => {
		const getContent = vi.fn(async () => ({
			...entryOk("e1", "r1"),
			data: { old_title: "x" },
		}));
		const updateContentFn = vi.fn(async ({ id, _rev }: { id: string; _rev: string }) => ({
			...entryOk(id, `${_rev}-u`),
			data: { old_title: "x", new_title: "x" },
		}));
		const content = makeContent({ getContent, updateContent: updateContentFn });
		await processEntry(
			copyStep,
			"e1",
			"en",
			{ locales: ["en"], content, idempotencyEnabled: true },
			emptyReport(copyStep.id),
			new Set(),
		);
		expect(updateContentFn.mock.calls[0]?.[0]).not.toHaveProperty("idempotencyKey");
	});
});

describe("applyOp schema idempotency stub", () => {
	type Call = {
		method: string;
		path: string;
		headers?: Record<string, string>;
	};

	function mockClient(
		handler: (call: Call) => Promise<{ data?: unknown; error?: unknown; response: Response }>,
	) {
		const calls: Call[] = [];
		const invoke = async (
			method: string,
			path: string,
			init?: { body?: unknown; headers?: Record<string, string> },
		) => {
			const call: Call = {
				method,
				path,
				...(init?.headers !== undefined ? { headers: init.headers } : {}),
			};
			calls.push(call);
			return handler(call);
		};
		return {
			calls,
			client: {
				GET: (path: string) => invoke("GET", path),
				POST: (path: string, init?: { body?: unknown; headers?: Record<string, string> }) =>
					invoke("POST", path, init),
				PUT: (path: string, init?: { body?: unknown; headers?: Record<string, string> }) =>
					invoke("PUT", path, init),
				DELETE: (path: string, init?: { headers?: Record<string, string> }) =>
					invoke("DELETE", path, init),
			},
		};
	}

	const createFieldOp: MigrationOp = {
		op: "createField",
		class: "safe",
		collectionSlug: "posts",
		field: {
			slug: "title",
			label: "Title",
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
		},
	};

	it("attaches Idempotency-Key on mutating POST when context enabled", async () => {
		const { calls, client } = mockClient(async (call) => {
			if (call.method === "GET") {
				return { error: { status: 404 }, response: new Response(null, { status: 404 }) };
			}
			return {
				data: { success: true, data: { slug: "title" } },
				response: new Response(null, { status: 201 }),
			};
		});

		await applyOp(createFieldOp, client as never, {
			migrationId: "mig_schema",
			stepIndex: 2,
			idempotencyEnabled: true,
		});

		const post = calls.find((c) => c.method === "POST");
		const get = calls.find((c) => c.method === "GET");
		expect(get?.headers).toBeUndefined();
		expect(post?.headers).toEqual({
			"Idempotency-Key": generateIdempotencyKey({
				migrationId: "mig_schema",
				stepIndex: 2,
				op: "schema.createField",
			}),
		});
	});

	it("omits Idempotency-Key when context disabled", async () => {
		const { calls, client } = mockClient(async (call) => {
			if (call.method === "GET") {
				return { error: { status: 404 }, response: new Response(null, { status: 404 }) };
			}
			return {
				data: { success: true, data: { slug: "title" } },
				response: new Response(null, { status: 201 }),
			};
		});

		await applyOp(createFieldOp, client as never, {
			migrationId: "mig_schema",
			stepIndex: 2,
			idempotencyEnabled: false,
		});

		const post = calls.find((c) => c.method === "POST");
		expect(post?.headers).toBeUndefined();
	});
});
