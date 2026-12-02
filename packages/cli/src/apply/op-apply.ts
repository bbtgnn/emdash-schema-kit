import type { MigrationOp } from "@bbtgnn/emdash-schema-kit-core";
import type { SchemaKitClient } from "../client.js";
import { generateIdempotencyKey } from "../idempotency/generate-key.js";
import { idempotencyHeaders, mergeIdempotencyHeaders } from "../idempotency/headers.js";

type CreateCollectionOp = Extract<MigrationOp, { op: "createCollection" }>;
type CreateFieldOp = Extract<MigrationOp, { op: "createField" }>;
type CreateBlockTypeOp = Extract<MigrationOp, { op: "createBlockType" }>;
type UpdateCollectionOp = Extract<MigrationOp, { op: "updateCollection" }>;
type UpdateFieldOp = Extract<MigrationOp, { op: "updateField" }>;

type NormalizedCollection = CreateCollectionOp["collection"];
type NormalizedField = CreateFieldOp["field"];
type NormalizedBlockType = CreateBlockTypeOp["blockType"];

export type ApplyOpResult =
	| { alreadyHeld: true; wrote: false }
	| { alreadyHeld: false; wrote: true }
	| { skipped: true; reason: string };

/** Optional flag-gated Idempotency-Key context (B3 stub; default off). */
export type ApplyOpIdempotencyContext = {
	migrationId: string;
	stepIndex: number;
	idempotencyEnabled: boolean;
};

type MutateInit = {
	params?: unknown;
	body?: unknown;
	headers?: Record<string, string>;
};

/** Attach Idempotency-Key on mutating REST inits when context is enabled. */
function withSchemaIdempotency<T extends MutateInit>(
	init: T,
	op: MigrationOp,
	ctx: ApplyOpIdempotencyContext | undefined,
): T {
	if (!ctx?.idempotencyEnabled) return init;
	const key = generateIdempotencyKey({
		migrationId: ctx.migrationId,
		stepIndex: ctx.stepIndex,
		op: `schema.${op.op}`,
	});
	return mergeIdempotencyHeaders(init, idempotencyHeaders(key, true)) as T;
}

function omitNulls(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(omitNulls);
	if (value !== null && typeof value === "object") {
		const out: Record<string, unknown> = {};
		for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
			if (child === null) continue;
			out[key] = omitNulls(child);
		}
		return out;
	}
	return value;
}

function supportsHasSeo(supports: string[] | undefined): boolean {
	return (supports ?? []).includes("seo");
}

function collectionCreateBody(collection: NormalizedCollection): Record<string, unknown> {
	const supports = collection.supports.filter((token: string) => token !== "seo");
	return omitNulls({
		slug: collection.slug,
		label: collection.label,
		labelSingular: collection.labelSingular,
		description: collection.description,
		icon: collection.icon,
		admin: collection.admin,
		supports: supports.length > 0 ? supports : undefined,
		urlPattern: collection.urlPattern,
		routable: collection.routable,
		hasSeo: supportsHasSeo(collection.supports),
		hidden: collection.hidden,
		sortOrder: collection.sortOrder,
		editLocking: collection.editLocking,
		group: collection.group,
	}) as Record<string, unknown>;
}

function collectionUpdateBody(patch: UpdateCollectionOp["patch"]): Record<string, unknown> {
	const body: Record<string, unknown> = {};
	if (patch.label !== undefined) body.label = patch.label;
	if (patch.labelSingular !== undefined) body.labelSingular = patch.labelSingular;
	if (patch.description !== undefined) body.description = patch.description;
	if (patch.icon !== undefined) body.icon = patch.icon;
	if (patch.admin !== undefined) body.admin = patch.admin;
	if (patch.supports !== undefined) {
		body.supports = patch.supports.filter((token: string) => token !== "seo");
		body.hasSeo = supportsHasSeo(patch.supports);
	}
	if (patch.urlPattern !== undefined) body.urlPattern = patch.urlPattern;
	if (patch.routable !== undefined) body.routable = patch.routable;
	if (patch.hidden !== undefined) body.hidden = patch.hidden;
	if (patch.sortOrder !== undefined) body.sortOrder = patch.sortOrder;
	if (patch.group !== undefined) body.group = patch.group;
	if (patch.editLocking !== undefined) body.editLocking = patch.editLocking;
	if (patch.titleField !== undefined) body.titleField = patch.titleField;
	if (patch.dateField !== undefined) body.dateField = patch.dateField;
	if (patch.commentsEnabled !== undefined) body.commentsEnabled = patch.commentsEnabled;
	return omitNulls(body) as Record<string, unknown>;
}

function fieldBody(
	field: NormalizedField | UpdateFieldOp["patch"] | { slug?: string },
): Record<string, unknown> {
	const record = field as Record<string, unknown>;
	return omitNulls({
		slug: typeof record.slug === "string" ? record.slug : undefined,
		label: record.label,
		type: record.type,
		required: record.required,
		unique: record.unique,
		defaultValue: record.defaultValue,
		validation: record.validation,
		widget: record.widget,
		options: record.options,
		sortOrder: record.sortOrder,
		searchable: record.searchable,
		indexed: record.indexed,
		translatable: record.translatable,
	}) as Record<string, unknown>;
}

/**
 * Block-version field body. EmDash `additionalProperties: false` — only slug/label/type
 * plus optional required/defaultValue/validation/options (no collection-only flags).
 */
function blockFieldBody(field: NormalizedField): Record<string, unknown> {
	const record = field as Record<string, unknown>;
	return omitNulls({
		slug: typeof record.slug === "string" ? record.slug : undefined,
		label: record.label,
		type: record.type,
		required: record.required,
		defaultValue: record.defaultValue,
		validation: record.validation,
		options: record.options,
	}) as Record<string, unknown>;
}

function blockCreateBody(blockType: NormalizedBlockType): Record<string, unknown> {
	const version =
		blockType.versions.find((v: { version: number }) => v.version === blockType.currentVersion) ??
		blockType.versions[0];
	return omitNulls({
		slug: blockType.slug,
		label: blockType.label,
		description: blockType.description,
		icon: blockType.icon,
		category: blockType.category,
		fields: (version?.fields ?? []).map((f: NormalizedField) => blockFieldBody(f)),
	}) as Record<string, unknown>;
}

type LiveBlockVersion = {
	version?: number;
	active?: boolean;
	fingerprint?: string;
	fields?: unknown[];
};

type LiveBlockType = {
	label?: string;
	description?: string;
	icon?: string;
	category?: string;
	currentVersion?: number;
	versions?: LiveBlockVersion[];
};

function unwrapBlockType(result: { data?: unknown }): LiveBlockType {
	const liveRaw = unwrapData(result) as LiveBlockType & { item?: LiveBlockType };
	return liveRaw.item ?? liveRaw;
}

function activeBlockVersion(live: LiveBlockType): LiveBlockVersion | undefined {
	return live.versions?.find((version) => version.active) ?? live.versions?.[0];
}

/** Compare field shapes for alreadyHeld — ignore kit defaults omitted by live API. */
function fieldShapeForCompare(field: Record<string, unknown>): Record<string, unknown> {
	return omitNulls({
		slug: field.slug,
		label: field.label,
		type: field.type,
		required: field.required === true ? true : undefined,
		defaultValue: field.defaultValue,
		validation: field.validation,
		options: field.options,
	}) as Record<string, unknown>;
}

function fieldsEquivalent(liveFields: unknown[] | undefined, expected: NormalizedField[]): boolean {
	const desired = expected
		.map((f) => fieldShapeForCompare(fieldBody(f)))
		.sort((a, b) => String(a.slug).localeCompare(String(b.slug)));
	const live = (liveFields ?? [])
		.filter((f): f is Record<string, unknown> => !!f && typeof f === "object")
		.map((f) => fieldShapeForCompare(f))
		.sort((a, b) => String(a.slug).localeCompare(String(b.slug)));
	return liveValueMatches(live, desired) && live.length === desired.length;
}

function responseStatus(result: { response?: Response; error?: unknown }): number | undefined {
	if (result.response) return result.response.status;
	if (result.error && typeof result.error === "object" && "status" in result.error) {
		const status = (result.error as { status?: unknown }).status;
		return typeof status === "number" ? status : undefined;
	}
	return undefined;
}

function isNotFound(result: { data?: unknown; error?: unknown; response?: Response }): boolean {
	const status = responseStatus(result);
	return status === 404;
}

function isSuccess(result: { data?: unknown; error?: unknown; response?: Response }): boolean {
	if (result.error) return false;
	const status = responseStatus(result);
	if (status !== undefined && status >= 400) return false;
	return result.data !== undefined;
}

/** DELETE (and similar) may return 2xx with an empty body. */
function isWriteOk(result: { data?: unknown; error?: unknown; response?: Response }): boolean {
	if (isSuccess(result)) return true;
	if (result.error) return false;
	const status = responseStatus(result);
	return status !== undefined && status >= 200 && status < 300;
}

function liveValueMatches(live: unknown, expected: unknown): boolean {
	if (expected === undefined) return true;
	if (expected === null) return live === null || live === undefined;
	if (Array.isArray(expected)) {
		if (!Array.isArray(live)) return false;
		if (expected.length !== live.length) return false;
		return expected.every((item, i) => liveValueMatches(live[i], item));
	}
	if (typeof expected === "object") {
		if (!live || typeof live !== "object") return false;
		const liveRec = live as Record<string, unknown>;
		for (const [key, value] of Object.entries(expected as Record<string, unknown>)) {
			if (!liveValueMatches(liveRec[key], value)) return false;
		}
		return true;
	}
	return live === expected;
}

function unwrapData(result: { data?: unknown }): unknown {
	const data = result.data;
	if (!data || typeof data !== "object") return data;
	const rec = data as Record<string, unknown>;
	if ("data" in rec) return rec.data;
	return data;
}

async function writeOrAcceptExists(
	write: () => Promise<{ data?: unknown; error?: unknown; response?: Response }>,
	probeExists: () => Promise<boolean>,
): Promise<ApplyOpResult> {
	const result = await write();
	if (isSuccess(result)) {
		return { alreadyHeld: false, wrote: true };
	}
	const status = responseStatus(result);
	if (status === 409 || status === 400) {
		if (await probeExists()) {
			return { alreadyHeld: true, wrote: false };
		}
	}
	const message =
		result.error && typeof result.error === "object" && "message" in result.error
			? String((result.error as { message: unknown }).message)
			: `schema write failed (HTTP ${status ?? "unknown"})`;
	throw new Error(message);
}

/**
 * Map a safe MigrationOp to OpenAPI REST with GET-before-write idempotency.
 * createRelation is a no-op (no public REST).
 * Optional idempotency context attaches Idempotency-Key on mutating calls (B3 stub).
 */
export async function applyOp(
	op: MigrationOp,
	client: SchemaKitClient,
	idempotency?: ApplyOpIdempotencyContext,
): Promise<ApplyOpResult> {
	switch (op.op) {
		case "createRelation":
			return { skipped: true, reason: "createRelation has no public REST" };

		case "createCollection": {
			const get = await client.GET("/_emdash/api/schema/collections/{slug}", {
				params: { path: { slug: op.collection.slug } },
			});
			let collectionResult: ApplyOpResult;
			if (!isNotFound(get) && isSuccess(get)) {
				collectionResult = { alreadyHeld: true, wrote: false };
			} else {
				collectionResult = await writeOrAcceptExists(
					() =>
						client.POST(
							"/_emdash/api/schema/collections",
							withSchemaIdempotency(
								{ body: collectionCreateBody(op.collection) as never },
								op,
								idempotency,
							) as never,
						),
					async () => {
						const again = await client.GET("/_emdash/api/schema/collections/{slug}", {
							params: { path: { slug: op.collection.slug } },
						});
						return !isNotFound(again) && isSuccess(again);
					},
				);
			}

			// Diff emits nested fields on createCollection (not separate fieldCreated
			// for brand-new collections). Apply them via field REST after the parent exists.
			let wroteNested = false;
			for (const field of op.collection.fields) {
				const fieldResult = await applyOp(
					{
						op: "createField",
						class: "safe",
						collectionSlug: op.collection.slug,
						field,
					},
					client,
					idempotency,
				);
				if ("wrote" in fieldResult && fieldResult.wrote) {
					wroteNested = true;
				}
			}

			if ("alreadyHeld" in collectionResult && collectionResult.alreadyHeld && !wroteNested) {
				return { alreadyHeld: true, wrote: false };
			}
			return { alreadyHeld: false, wrote: true };
		}

		case "updateCollection": {
			const get = await client.GET("/_emdash/api/schema/collections/{slug}", {
				params: { path: { slug: op.collectionSlug } },
			});
			if (isNotFound(get) || !isSuccess(get)) {
				throw new Error(`Collection ${op.collectionSlug} not found for update`);
			}
			const live = unwrapData(get);
			const desired = collectionUpdateBody(op.patch);
			if (liveValueMatches(live, desired)) {
				return { alreadyHeld: true, wrote: false };
			}
			const put = await client.PUT(
				"/_emdash/api/schema/collections/{slug}",
				withSchemaIdempotency(
					{
						params: { path: { slug: op.collectionSlug } },
						body: desired as never,
					},
					op,
					idempotency,
				) as never,
			);
			if (!isSuccess(put)) {
				throw new Error(`Failed to update collection ${op.collectionSlug}`);
			}
			return { alreadyHeld: false, wrote: true };
		}

		case "createField": {
			const get = await client.GET("/_emdash/api/schema/collections/{slug}/fields/{fieldSlug}", {
				params: { path: { slug: op.collectionSlug, fieldSlug: op.field.slug } },
			});
			if (!isNotFound(get) && isSuccess(get)) {
				return { alreadyHeld: true, wrote: false };
			}
			return writeOrAcceptExists(
				() =>
					client.POST(
						"/_emdash/api/schema/collections/{slug}/fields",
						withSchemaIdempotency(
							{
								params: { path: { slug: op.collectionSlug } },
								body: fieldBody(op.field) as never,
							},
							op,
							idempotency,
						) as never,
					),
				async () => {
					const again = await client.GET(
						"/_emdash/api/schema/collections/{slug}/fields/{fieldSlug}",
						{
							params: { path: { slug: op.collectionSlug, fieldSlug: op.field.slug } },
						},
					);
					return !isNotFound(again) && isSuccess(again);
				},
			);
		}

		case "updateField": {
			const get = await client.GET("/_emdash/api/schema/collections/{slug}/fields/{fieldSlug}", {
				params: { path: { slug: op.collectionSlug, fieldSlug: op.fieldSlug } },
			});
			if (isNotFound(get) || !isSuccess(get)) {
				throw new Error(`Field ${op.collectionSlug}.${op.fieldSlug} not found for update`);
			}
			const live = unwrapData(get);
			const desired = fieldBody(op.patch);
			if (liveValueMatches(live, desired)) {
				return { alreadyHeld: true, wrote: false };
			}
			const put = await client.PUT(
				"/_emdash/api/schema/collections/{slug}/fields/{fieldSlug}",
				withSchemaIdempotency(
					{
						params: { path: { slug: op.collectionSlug, fieldSlug: op.fieldSlug } },
						body: desired as never,
					},
					op,
					idempotency,
				) as never,
			);
			if (!isSuccess(put)) {
				throw new Error(`Failed to update field ${op.collectionSlug}.${op.fieldSlug}`);
			}
			return { alreadyHeld: false, wrote: true };
		}

		case "retypeField": {
			const get = await client.GET("/_emdash/api/schema/collections/{slug}/fields/{fieldSlug}", {
				params: { path: { slug: op.collectionSlug, fieldSlug: op.fieldSlug } },
			});
			if (isNotFound(get) || !isSuccess(get)) {
				throw new Error(`Field ${op.collectionSlug}.${op.fieldSlug} not found for retype`);
			}
			const live = unwrapData(get) as { type?: string } | null;
			if (live?.type === op.toType) {
				return { alreadyHeld: true, wrote: false };
			}
			const put = await client.PUT(
				"/_emdash/api/schema/collections/{slug}/fields/{fieldSlug}",
				withSchemaIdempotency(
					{
						params: { path: { slug: op.collectionSlug, fieldSlug: op.fieldSlug } },
						body: { type: op.toType } as never,
					},
					op,
					idempotency,
				) as never,
			);
			if (!isSuccess(put)) {
				throw new Error(`Failed to retype field ${op.collectionSlug}.${op.fieldSlug}`);
			}
			return { alreadyHeld: false, wrote: true };
		}

		case "reorderCollections": {
			const slugs = [...op.order]
				.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
				.map((entry) => entry.slug);
			const post = await client.POST(
				"/_emdash/api/schema/collections/reorder",
				withSchemaIdempotency({ body: { slugs } as never }, op, idempotency) as never,
			);
			if (!isSuccess(post)) {
				throw new Error("Failed to reorder collections");
			}
			return { alreadyHeld: false, wrote: true };
		}

		case "reorderFields": {
			const fieldSlugs = [...op.order]
				.sort((a, b) => a.sortOrder - b.sortOrder)
				.map((entry) => entry.slug);
			const post = await client.POST(
				"/_emdash/api/schema/collections/{slug}/fields/reorder",
				withSchemaIdempotency(
					{
						params: { path: { slug: op.collectionSlug } },
						body: { fieldSlugs } as never,
					},
					op,
					idempotency,
				) as never,
			);
			if (!isSuccess(post)) {
				throw new Error(`Failed to reorder fields for ${op.collectionSlug}`);
			}
			return { alreadyHeld: false, wrote: true };
		}

		case "createBlockType": {
			const get = await client.GET("/_emdash/api/schema/block-types/{slug}", {
				params: { path: { slug: op.blockType.slug } },
			});
			if (!isNotFound(get) && isSuccess(get)) {
				return { alreadyHeld: true, wrote: false };
			}
			return writeOrAcceptExists(
				() =>
					client.POST(
						"/_emdash/api/schema/block-types",
						withSchemaIdempotency(
							{ body: blockCreateBody(op.blockType) as never },
							op,
							idempotency,
						) as never,
					),
				async () => {
					const again = await client.GET("/_emdash/api/schema/block-types/{slug}", {
						params: { path: { slug: op.blockType.slug } },
					});
					return !isNotFound(again) && isSuccess(again);
				},
			);
		}

		case "compatibleUpdateBlockType": {
			const get = await client.GET("/_emdash/api/schema/block-types/{slug}", {
				params: { path: { slug: op.blockTypeSlug } },
			});
			if (isNotFound(get) || !isSuccess(get)) {
				throw new Error(`Block type ${op.blockTypeSlug} not found for update`);
			}
			const live = unwrapBlockType(get);
			const desiredMeta = omitNulls({
				label: op.patch.label,
				description: op.patch.description,
				icon: op.patch.icon,
				category: op.patch.category,
			}) as Record<string, unknown>;

			const patchVersions = op.patch.versions;
			const activeVersionNumber = live.currentVersion ?? activeBlockVersion(live)?.version;
			const patchActiveFields =
				patchVersions === undefined
					? undefined
					: patchVersions.find((v) => v.version === activeVersionNumber)?.fields;

			const metaHeld = liveValueMatches(live, desiredMeta);
			const fieldsHeld =
				patchActiveFields === undefined ||
				fieldsEquivalent(
					live.versions?.find((v) => v.version === activeVersionNumber)?.fields ??
						activeBlockVersion(live)?.fields,
					patchActiveFields,
				);
			if (metaHeld && fieldsHeld) {
				return { alreadyHeld: true, wrote: false };
			}

			const active = activeBlockVersion(live);
			const expectedFingerprint = active?.fingerprint;
			if (!expectedFingerprint) {
				throw new Error(`Block type ${op.blockTypeSlug} missing version fingerprint`);
			}
			const put = await client.PUT(
				"/_emdash/api/schema/block-types/{slug}",
				withSchemaIdempotency(
					{
						params: { path: { slug: op.blockTypeSlug } },
						body: {
							expectedFingerprint,
							...desiredMeta,
							...(patchActiveFields !== undefined
								? { fields: patchActiveFields.map((f) => blockFieldBody(f)) }
								: {}),
						} as never,
					},
					op,
					idempotency,
				) as never,
			);
			if (!isSuccess(put)) {
				throw new Error(`Failed to update block type ${op.blockTypeSlug}`);
			}
			return { alreadyHeld: false, wrote: true };
		}

		case "createBlockTypeVersion": {
			const get = await client.GET("/_emdash/api/schema/block-types/{slug}", {
				params: { path: { slug: op.blockTypeSlug } },
			});
			if (isNotFound(get) || !isSuccess(get)) {
				throw new Error(`Block type ${op.blockTypeSlug} not found for createBlockTypeVersion`);
			}
			const live = unwrapBlockType(get);
			const existing = live.versions?.find((v) => v.version === op.version);
			if (existing) {
				if (fieldsEquivalent(existing.fields, op.fields)) {
					return { alreadyHeld: true, wrote: false };
				}
				throw new Error(
					`Block type ${op.blockTypeSlug} version ${op.version} exists with different fields`,
				);
			}
			const active = activeBlockVersion(live);
			const expectedFingerprint = active?.fingerprint;
			if (!expectedFingerprint) {
				throw new Error(`Block type ${op.blockTypeSlug} missing version fingerprint`);
			}
			const put = await client.PUT(
				"/_emdash/api/schema/block-types/{slug}",
				withSchemaIdempotency(
					{
						params: { path: { slug: op.blockTypeSlug } },
						body: {
							expectedFingerprint,
							fields: op.fields.map((f) => blockFieldBody(f)),
							breaking: true,
						} as never,
					},
					op,
					idempotency,
				) as never,
			);
			if (!isSuccess(put)) {
				throw new Error(`Failed to create block type version ${op.blockTypeSlug}@${op.version}`);
			}
			const after = unwrapBlockType(put);
			const created = after.versions?.find((v) => v.version === op.version);
			if (!created) {
				throw new Error(
					`Breaking PUT for ${op.blockTypeSlug} did not create version ${op.version} (EmDash assigns next integer — DSL must be contiguous max+1)`,
				);
			}
			return { alreadyHeld: false, wrote: true };
		}

		case "activateBlockTypeVersion": {
			const get = await client.GET("/_emdash/api/schema/block-types/{slug}", {
				params: { path: { slug: op.blockTypeSlug } },
			});
			if (isNotFound(get) || !isSuccess(get)) {
				throw new Error(`Block type ${op.blockTypeSlug} not found for activate`);
			}
			const live = unwrapBlockType(get);
			// Prefer currentVersion over version.active alone (active flag can lag / disagree).
			if (live.currentVersion === op.version) {
				return { alreadyHeld: true, wrote: false };
			}
			const active = activeBlockVersion(live);
			const expectedFingerprint = active?.fingerprint;
			if (!expectedFingerprint) {
				throw new Error(`Block type ${op.blockTypeSlug} missing version fingerprint`);
			}
			const post = await client.POST(
				"/_emdash/api/schema/block-types/{slug}/versions/{version}/activate",
				withSchemaIdempotency(
					{
						params: { path: { slug: op.blockTypeSlug, version: op.version } },
						body: { expectedFingerprint } as never,
					},
					op,
					idempotency,
				) as never,
			);
			if (!isSuccess(post)) {
				throw new Error(`Failed to activate block type ${op.blockTypeSlug} version ${op.version}`);
			}
			const after = unwrapBlockType(post);
			if (after.currentVersion !== op.version) {
				throw new Error(
					`Activate ${op.blockTypeSlug}@${op.version} response omitted or mismatched currentVersion (got ${String(after.currentVersion)})`,
				);
			}
			return { alreadyHeld: false, wrote: true };
		}

		case "deleteField": {
			const path = {
				slug: op.collectionSlug,
				fieldSlug: op.fieldSlug,
			};
			const get = await client.GET("/_emdash/api/schema/collections/{slug}/fields/{fieldSlug}", {
				params: { path },
			});
			if (isNotFound(get)) {
				return { alreadyHeld: true, wrote: false };
			}
			if (!isSuccess(get)) {
				throw new Error(`Failed to probe field ${op.collectionSlug}.${op.fieldSlug} before delete`);
			}
			const del = await client.DELETE(
				"/_emdash/api/schema/collections/{slug}/fields/{fieldSlug}",
				withSchemaIdempotency({ params: { path } }, op, idempotency) as never,
			);
			if (isWriteOk(del)) {
				return { alreadyHeld: false, wrote: true };
			}
			if (isNotFound(del)) {
				const again = await client.GET(
					"/_emdash/api/schema/collections/{slug}/fields/{fieldSlug}",
					{ params: { path } },
				);
				if (isNotFound(again)) {
					return { alreadyHeld: false, wrote: true };
				}
			}
			throw new Error(`Failed to delete field ${op.collectionSlug}.${op.fieldSlug}`);
		}

		case "deleteCollection": {
			const path = { slug: op.collectionSlug };
			const get = await client.GET("/_emdash/api/schema/collections/{slug}", {
				params: { path },
			});
			if (isNotFound(get)) {
				return { alreadyHeld: true, wrote: false };
			}
			if (!isSuccess(get)) {
				throw new Error(`Failed to probe collection ${op.collectionSlug} before delete`);
			}
			const del = await client.DELETE(
				"/_emdash/api/schema/collections/{slug}",
				withSchemaIdempotency({ params: { path } }, op, idempotency) as never,
			);
			if (isWriteOk(del)) {
				return { alreadyHeld: false, wrote: true };
			}
			if (isNotFound(del)) {
				const again = await client.GET("/_emdash/api/schema/collections/{slug}", {
					params: { path },
				});
				if (isNotFound(again)) {
					return { alreadyHeld: false, wrote: true };
				}
			}
			throw new Error(`Failed to delete collection ${op.collectionSlug}`);
		}

		case "deleteBlockType":
		case "deleteRelation":
		case "updateRelation":
			throw new Error(`Op ${op.op} is unsupported — blocked (M7+)`);

		default: {
			const _exhaustive: never = op;
			void _exhaustive;
			throw new Error("Unhandled migration op");
		}
	}
}
