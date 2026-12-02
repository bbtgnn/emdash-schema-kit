/**
 * Create-time fidelity (bugs 3/4): createCollection must land titleField / dateField /
 * commentsEnabled / supports exactly, and createBlockType must land every version +
 * the active pointer. A small stateful fake of the EmDash 1.6.0 schema REST (behaviour
 * taken from node_modules/emdash: zod strips unknown keys, `supports ?? default`,
 * titleField validated against existing fields, breaking PUT appends max+1 without
 * activating, activate flips currentVersion) lets us assert the exact request sequence
 * and that re-running is a no-op.
 */
import type { MigrationOp } from "@bbtgnn/emdash-schema-kit-core";
import { describe, expect, it } from "vitest";
import { applyOp } from "../../src/apply/idempotent-schema-writer.js";
import {
	mapBlockCreate,
	mapBlockField,
	mapCollectionCreate,
	mapField,
	mapFieldUpdate,
} from "../../src/apply/op-body-mapper.js";

type CreateCollectionOp = Extract<MigrationOp, { op: "createCollection" }>;
type CreateBlockTypeOp = Extract<MigrationOp, { op: "createBlockType" }>;
type NormalizedCollection = CreateCollectionOp["collection"];
type NormalizedField = NormalizedCollection["fields"][number];
type NormalizedBlockType = CreateBlockTypeOp["blockType"];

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
		supports: ["drafts", "revisions"],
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

type Call = {
	method: string;
	path: string;
	params?: Record<string, unknown>;
	body?: Record<string, unknown>;
};
type Result = { data?: unknown; error?: unknown; response: Response };

const ok = (data: unknown, status = 200): Result => ({
	data: { success: true, data },
	response: new Response(null, { status }),
});
const fail = (status: number, message = "failed"): Result => ({
	error: { status, message },
	response: new Response(null, { status }),
});

type LiveCollection = Record<string, unknown> & { slug: string };
type LiveVersion = {
	version: number;
	active: boolean;
	fingerprint: string;
	fields: Record<string, unknown>[];
};
type LiveBlock = Record<string, unknown> & {
	slug: string;
	currentVersion: number;
	versions: LiveVersion[];
};

const CREATE_COLLECTION_KEYS = [
	"slug",
	"label",
	"labelSingular",
	"description",
	"icon",
	"admin",
	"supports",
	"urlPattern",
	"routable",
	"hasSeo",
	"hidden",
	"sortOrder",
	"editLocking",
	"group",
];

const fingerprint = (fields: unknown) => `fp:${JSON.stringify(fields)}`;

function fakeEmDash(seed?: { blocks?: LiveBlock[]; collections?: LiveCollection[] }) {
	const calls: Call[] = [];
	const collections = new Map<string, LiveCollection>(
		(seed?.collections ?? []).map((c) => [c.slug, c]),
	);
	const fields = new Map<string, Record<string, unknown>>();
	const blocks = new Map<string, LiveBlock>((seed?.blocks ?? []).map((b) => [b.slug, b]));

	const withActive = (block: LiveBlock): LiveBlock => ({
		...block,
		versions: block.versions.map((v) => ({ ...v, active: v.version === block.currentVersion })),
	});

	const route = (
		method: string,
		path: string,
		init?: { params?: { path?: Record<string, string> }; body?: Record<string, unknown> },
	): Result => {
		const p = init?.params?.path ?? {};
		const body = init?.body ?? {};
		const fieldSlugsOf = (collectionSlug: string) =>
			[...fields.keys()]
				.filter((k) => k.startsWith(`${collectionSlug}/`))
				.map((k) => k.split("/")[1]);

		if (path === "/_emdash/api/schema/collections" && method === "POST") {
			const slug = String(body.slug);
			if (collections.has(slug)) return fail(409);
			const item: LiveCollection = {
				slug,
				titleField: null,
				dateField: null,
				commentsEnabled: false,
			};
			for (const key of CREATE_COLLECTION_KEYS) if (key in body) item[key] = body[key];
			item.supports = body.supports ?? ["drafts", "revisions"]; // registry: input.supports ?? default
			collections.set(slug, item);
			return ok({ item }, 201);
		}
		if (path === "/_emdash/api/schema/collections/{slug}") {
			const item = collections.get(p.slug as string);
			if (method === "GET") return item ? ok({ item }) : fail(404);
			if (method === "PUT") {
				if (!item) return fail(404);
				const title = body.titleField as string | null | undefined;
				if (title && !fieldSlugsOf(item.slug).includes(title))
					return fail(400, "titleField not a field");
				Object.assign(item, body);
				return ok({ item });
			}
		}
		if (path === "/_emdash/api/schema/collections/{slug}/fields/{fieldSlug}" && method === "GET") {
			const item = fields.get(`${p.slug}/${p.fieldSlug}`);
			return item ? ok({ item }) : fail(404);
		}
		if (path === "/_emdash/api/schema/collections/{slug}/fields" && method === "POST") {
			if (!collections.has(p.slug as string)) return fail(404);
			fields.set(`${p.slug}/${body.slug}`, body);
			return ok({ item: body }, 201);
		}
		if (path === "/_emdash/api/schema/block-types" && method === "POST") {
			const slug = String(body.slug);
			if (blocks.has(slug)) return fail(409);
			const bodyFields = body.fields as Record<string, unknown>[];
			blocks.set(slug, {
				slug,
				label: body.label,
				currentVersion: 1,
				versions: [
					{ version: 1, active: true, fingerprint: fingerprint(bodyFields), fields: bodyFields },
				],
			});
			return ok({ item: withActive(blocks.get(slug) as LiveBlock) }, 201);
		}
		if (path === "/_emdash/api/schema/block-types/{slug}") {
			const block = blocks.get(p.slug as string);
			if (method === "GET") return block ? ok({ item: withActive(block) }) : fail(404);
			if (method === "PUT") {
				if (!block) return fail(404);
				const active = block.versions.find(
					(v) => v.version === block.currentVersion,
				) as LiveVersion;
				if (body.expectedFingerprint !== active.fingerprint) return fail(409, "CONFLICT");
				const next = body.fields as Record<string, unknown>[] | undefined;
				if (next && JSON.stringify(next) !== JSON.stringify(active.fields)) {
					// Treated as breaking (any difference); registry appends max+1, never activates.
					if (!body.breaking) return fail(409, "BLOCK_TYPE_BREAKING_CHANGE");
					const existingRetry = block.versions.find(
						(v) => v.version !== block.currentVersion && v.fingerprint === fingerprint(next),
					);
					if (!existingRetry) {
						block.versions.push({
							version: Math.max(...block.versions.map((v) => v.version)) + 1,
							active: false,
							fingerprint: fingerprint(next),
							fields: next,
						});
					}
				}
				return ok({ item: withActive(block) });
			}
		}
		if (
			path === "/_emdash/api/schema/block-types/{slug}/versions/{version}/activate" &&
			method === "POST"
		) {
			const block = blocks.get(p.slug as string);
			if (!block) return fail(404);
			const active = block.versions.find((v) => v.version === block.currentVersion) as LiveVersion;
			if (body.expectedFingerprint !== active.fingerprint) return fail(409, "CONFLICT");
			if (!block.versions.some((v) => v.version === Number(p.version)))
				return fail(409, "no such version");
			block.currentVersion = Number(p.version);
			return ok({ item: withActive(block) });
		}
		throw new Error(`fake EmDash: unhandled ${method} ${path}`);
	};

	const invoke = async (
		method: string,
		path: string,
		init?: { params?: { path?: Record<string, string> }; body?: unknown },
	) => {
		const call: Call = { method, path };
		if (init?.params?.path) call.params = init.params.path;
		if (init?.body !== undefined) call.body = init.body as Record<string, unknown>;
		calls.push(call);
		return route(method, path, init as never);
	};

	return {
		calls,
		collections,
		fields,
		blocks,
		client: {
			GET: (path: string, init?: never) => invoke("GET", path, init),
			POST: (path: string, init?: never) => invoke("POST", path, init),
			PUT: (path: string, init?: never) => invoke("PUT", path, init),
		} as never,
		writes: () => calls.filter((c) => c.method !== "GET"),
	};
}

const summarize = (calls: Call[]) =>
	calls.map((c) => {
		const params = c.params ? Object.values(c.params).join("/") : "";
		return `${c.method} ${c.path}${params ? ` [${params}]` : ""}`;
	});

describe("createCollection fidelity (bug 3)", () => {
	const homepage = collection({
		slug: "homepage",
		label: "Homepage",
		titleField: "hero_title",
		dateField: "published",
		commentsEnabled: true,
		fields: [
			field({ slug: "hero_title", label: "Hero title" }),
			field({ slug: "published", label: "Published", type: "datetime", sortOrder: 1 }),
		],
	});
	const op: MigrationOp = { op: "createCollection", class: "safe", collection: homepage };

	it("PUTs titleField/dateField/commentsEnabled after the collection and its fields exist", async () => {
		const server = fakeEmDash();
		await expect(applyOp(op, server.client)).resolves.toEqual({ alreadyHeld: false, wrote: true });

		expect(summarize(server.calls)).toEqual([
			"GET /_emdash/api/schema/collections/{slug} [homepage]",
			"POST /_emdash/api/schema/collections",
			"GET /_emdash/api/schema/collections/{slug}/fields/{fieldSlug} [homepage/hero_title]",
			"POST /_emdash/api/schema/collections/{slug}/fields [homepage]",
			"GET /_emdash/api/schema/collections/{slug}/fields/{fieldSlug} [homepage/published]",
			"POST /_emdash/api/schema/collections/{slug}/fields [homepage]",
			"GET /_emdash/api/schema/collections/{slug} [homepage]",
			"PUT /_emdash/api/schema/collections/{slug} [homepage]",
		]);
		const post = server.calls[1]?.body;
		expect(post).not.toHaveProperty("titleField");
		expect(post).not.toHaveProperty("dateField");
		expect(post).not.toHaveProperty("commentsEnabled");
		expect(server.calls.at(-1)?.body).toEqual({
			titleField: "hero_title",
			dateField: "published",
			commentsEnabled: true,
		});
		expect(server.collections.get("homepage")).toMatchObject({
			titleField: "hero_title",
			dateField: "published",
			commentsEnabled: true,
		});
	});

	it("is idempotent on re-run: probes only, no writes", async () => {
		const server = fakeEmDash();
		await applyOp(op, server.client);
		server.calls.length = 0;

		await expect(applyOp(op, server.client)).resolves.toEqual({ alreadyHeld: true, wrote: false });
		expect(server.writes()).toEqual([]);
	});

	it("resumes when the collection and fields exist but the follow-up PUT never ran", async () => {
		const server = fakeEmDash();
		await applyOp(
			{
				...op,
				collection: { ...homepage, titleField: null, dateField: null, commentsEnabled: null },
			},
			server.client,
		);
		server.calls.length = 0;

		await expect(applyOp(op, server.client)).resolves.toEqual({ alreadyHeld: false, wrote: true });
		expect(summarize(server.writes())).toEqual([
			"PUT /_emdash/api/schema/collections/{slug} [homepage]",
		]);
		expect(server.collections.get("homepage")).toMatchObject({ titleField: "hero_title" });
	});

	it("sends no follow-up PUT when titleField/dateField/commentsEnabled are all default", async () => {
		const server = fakeEmDash();
		await applyOp(
			{
				op: "createCollection",
				class: "safe",
				collection: collection({ slug: "posts", label: "Posts" }),
			},
			server.client,
		);
		expect(server.writes().map((c) => c.method)).toEqual(["POST"]);
	});

	it("applies an empty supports list exactly (does not fall back to drafts+revisions)", async () => {
		const server = fakeEmDash();
		await applyOp(
			{
				op: "createCollection",
				class: "safe",
				collection: collection({ slug: "plain", label: "Plain", supports: [] }),
			},
			server.client,
		);
		expect(server.calls[1]?.body?.supports).toEqual([]);
		expect(server.collections.get("plain")?.supports).toEqual([]);
	});

	it("maps supports ['seo'] to supports [] + hasSeo (not the server default)", () => {
		const body = mapCollectionCreate(collection({ slug: "s", label: "S", supports: ["seo"] }));
		expect(body.supports).toEqual([]);
		expect(body.hasSeo).toBe(true);
	});

	it("sends non-default supports verbatim", () => {
		const body = mapCollectionCreate(
			collection({ slug: "s", label: "S", supports: ["drafts", "search", "seo"] }),
		);
		expect(body.supports).toEqual(["drafts", "search"]);
		expect(body.hasSeo).toBe(true);
	});
});

describe("update clears", () => {
	it("PUTs titleField: null when the live collection still has one (item-wrapped GET)", async () => {
		const server = fakeEmDash({
			collections: [
				{ slug: "homepage", label: "Homepage", titleField: "hero_title", commentsEnabled: true },
			],
		});
		await expect(
			applyOp(
				{
					op: "updateCollection",
					class: "safe",
					collectionSlug: "homepage",
					patch: { titleField: null, commentsEnabled: null },
				},
				server.client,
			),
		).resolves.toEqual({ alreadyHeld: false, wrote: true });
		expect(server.writes()[0]?.body).toEqual({ titleField: null, commentsEnabled: false });
		expect(server.collections.get("homepage")).toMatchObject({
			titleField: null,
			commentsEnabled: false,
		});
	});

	it("is alreadyHeld when the cleared collection properties are already absent", async () => {
		const server = fakeEmDash({
			collections: [
				{
					slug: "homepage",
					label: "Homepage",
					titleField: null,
					commentsEnabled: false,
					icon: null,
				},
			],
		});
		await expect(
			applyOp(
				{
					op: "updateCollection",
					class: "safe",
					collectionSlug: "homepage",
					patch: { titleField: null, commentsEnabled: null, icon: null },
				},
				server.client,
			),
		).resolves.toEqual({ alreadyHeld: true, wrote: false });
		expect(server.writes()).toEqual([]);
	});

	it("PUTs validation: null / defaultValue: null for field clears", () => {
		expect(mapFieldUpdate({ validation: null, defaultValue: null, widget: null })).toEqual({
			validation: null,
			defaultValue: null,
		});
	});

	it("does not treat an item-wrapped live field as already holding a changed patch", async () => {
		const calls: Call[] = [];
		const client = {
			GET: async () => ok({ item: { slug: "title", label: "Old", validation: { minLength: 1 } } }),
			PUT: async (path: string, init: { body: Record<string, unknown> }) => {
				calls.push({ method: "PUT", path, body: init.body });
				return ok({ item: {} });
			},
		};
		await expect(
			applyOp(
				{
					op: "updateField",
					class: "safe",
					collectionSlug: "posts",
					fieldSlug: "title",
					patch: { validation: null },
				},
				client as never,
			),
		).resolves.toEqual({ alreadyHeld: false, wrote: true });
		expect(calls[0]?.body).toEqual({ validation: null });
	});
});

describe("nested nulls in opaque values", () => {
	it("keeps nulls inside defaultValue / options for create bodies", () => {
		const body = mapField(
			field({
				slug: "cfg",
				label: "Cfg",
				type: "json",
				defaultValue: { a: null, list: [null, { b: null }] },
				options: { hint: null },
				validation: { minLength: 1 } as never,
			}),
		);
		expect(body.defaultValue).toEqual({ a: null, list: [null, { b: null }] });
		expect(body.options).toEqual({ hint: null });
	});

	it("keeps nulls inside block field defaultValue but strips them from validation", () => {
		const body = mapBlockField(
			field({
				slug: "cfg",
				label: "Cfg",
				defaultValue: { a: null },
				validation: { minLength: 1, pattern: null } as never,
			}),
		);
		expect(body.defaultValue).toEqual({ a: null });
		expect(body.validation).toEqual({ minLength: 1 });
	});
});

describe("createBlockType multi-version (bug 4)", () => {
	const v1 = [field({ slug: "heading", label: "Heading" })];
	const v2 = [field({ slug: "heading", label: "Heading" }), field({ slug: "sub", label: "Sub" })];
	const v3 = [field({ slug: "heading", label: "Heading" }), field({ slug: "cta", label: "CTA" })];
	const blockType = (
		versions: { version: number; fields: NormalizedField[] }[],
		currentVersion: number,
	): NormalizedBlockType => ({
		slug: "hero",
		label: "Hero",
		description: null,
		icon: null,
		category: null,
		currentVersion,
		versions,
	});
	const wireFields = (fields: NormalizedField[]) => fields.map((f) => mapBlockField(f));

	it("POSTs v1 fields, PUTs later versions in order, then activates currentVersion", async () => {
		const bt = blockType(
			[
				{ version: 1, fields: v1 },
				{ version: 2, fields: v2 },
			],
			2,
		);
		const server = fakeEmDash();
		await expect(
			applyOp({ op: "createBlockType", class: "safe", blockType: bt }, server.client),
		).resolves.toEqual({ alreadyHeld: false, wrote: true });

		expect(summarize(server.writes())).toEqual([
			"POST /_emdash/api/schema/block-types",
			"PUT /_emdash/api/schema/block-types/{slug} [hero]",
			"POST /_emdash/api/schema/block-types/{slug}/versions/{version}/activate [hero/2]",
		]);
		const [post, put, activate] = server.writes();
		expect(post?.body?.fields).toEqual(wireFields(v1));
		expect(put?.body).toEqual({
			expectedFingerprint: fingerprint(wireFields(v1)),
			fields: wireFields(v2),
			breaking: true,
		});
		expect(activate?.body).toEqual({ expectedFingerprint: fingerprint(wireFields(v1)) });

		const live = server.blocks.get("hero");
		expect(live?.currentVersion).toBe(2);
		expect(live?.versions.map((v) => [v.version, v.fields])).toEqual([
			[1, wireFields(v1)],
			[2, wireFields(v2)],
		]);
	});

	it("creates three versions in ascending order regardless of input order, keeping v1 active when current is 1", async () => {
		const bt = blockType(
			[
				{ version: 3, fields: v3 },
				{ version: 1, fields: v1 },
				{ version: 2, fields: v2 },
			],
			1,
		);
		const server = fakeEmDash();
		await applyOp({ op: "createBlockType", class: "safe", blockType: bt }, server.client);

		expect(summarize(server.writes())).toEqual([
			"POST /_emdash/api/schema/block-types",
			"PUT /_emdash/api/schema/block-types/{slug} [hero]",
			"PUT /_emdash/api/schema/block-types/{slug} [hero]",
		]);
		expect(server.writes()[1]?.body?.fields).toEqual(wireFields(v2));
		expect(server.writes()[2]?.body?.fields).toEqual(wireFields(v3));
		const live = server.blocks.get("hero");
		expect(live?.currentVersion).toBe(1);
		expect(live?.versions.map((v) => v.version)).toEqual([1, 2, 3]);
	});

	it("single-version block types still emit exactly one POST", async () => {
		const server = fakeEmDash();
		await applyOp(
			{
				op: "createBlockType",
				class: "safe",
				blockType: blockType([{ version: 1, fields: v1 }], 1),
			},
			server.client,
		);
		expect(summarize(server.calls)).toEqual([
			"GET /_emdash/api/schema/block-types/{slug} [hero]",
			"POST /_emdash/api/schema/block-types",
		]);
	});

	it("resumes a partially-created block type (v1 only) without re-POSTing", async () => {
		const bt = blockType(
			[
				{ version: 1, fields: v1 },
				{ version: 2, fields: v2 },
			],
			2,
		);
		const server = fakeEmDash({
			blocks: [
				{
					slug: "hero",
					label: "Hero",
					currentVersion: 1,
					versions: [
						{
							version: 1,
							active: true,
							fingerprint: fingerprint(wireFields(v1)),
							fields: wireFields(v1),
						},
					],
				},
			],
		});
		await expect(
			applyOp({ op: "createBlockType", class: "safe", blockType: bt }, server.client),
		).resolves.toEqual({ alreadyHeld: false, wrote: true });
		expect(summarize(server.writes())).toEqual([
			"PUT /_emdash/api/schema/block-types/{slug} [hero]",
			"POST /_emdash/api/schema/block-types/{slug}/versions/{version}/activate [hero/2]",
		]);
		expect(server.blocks.get("hero")?.currentVersion).toBe(2);
	});

	it("resumes when all versions exist but activation never ran", async () => {
		const bt = blockType(
			[
				{ version: 1, fields: v1 },
				{ version: 2, fields: v2 },
			],
			2,
		);
		const server = fakeEmDash({
			blocks: [
				{
					slug: "hero",
					label: "Hero",
					currentVersion: 1,
					versions: [
						{
							version: 1,
							active: true,
							fingerprint: fingerprint(wireFields(v1)),
							fields: wireFields(v1),
						},
						{
							version: 2,
							active: false,
							fingerprint: fingerprint(wireFields(v2)),
							fields: wireFields(v2),
						},
					],
				},
			],
		});
		await applyOp({ op: "createBlockType", class: "safe", blockType: bt }, server.client);
		expect(summarize(server.writes())).toEqual([
			"POST /_emdash/api/schema/block-types/{slug}/versions/{version}/activate [hero/2]",
		]);
	});

	it("is a no-op when fully applied", async () => {
		const bt = blockType(
			[
				{ version: 1, fields: v1 },
				{ version: 2, fields: v2 },
			],
			2,
		);
		const server = fakeEmDash();
		await applyOp({ op: "createBlockType", class: "safe", blockType: bt }, server.client);
		server.calls.length = 0;
		await expect(
			applyOp({ op: "createBlockType", class: "safe", blockType: bt }, server.client),
		).resolves.toEqual({ alreadyHeld: true, wrote: false });
		expect(server.writes()).toEqual([]);
	});

	it("mapBlockCreate posts the lowest version's fields, not the active one", () => {
		const body = mapBlockCreate(
			blockType(
				[
					{ version: 2, fields: v2 },
					{ version: 1, fields: v1 },
				],
				2,
			),
		);
		expect(body.fields).toEqual(wireFields(v1));
	});
});
