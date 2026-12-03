import {
	buildSnapshot,
	defineCollection,
	defineField,
	defineSchema,
	normalizeSchema,
	type SnapshotDocument,
} from "@bbtgnn/emdash-schema-kit-core";
import { describe } from "vitest";
import { createSchemaKitClient } from "../../src/client.js";
import type { LiveAuth } from "./helpers.js";

export type LiveFieldSpec = {
	slug: string;
	label: string;
	required?: boolean;
	sortOrder?: number;
};

/** Vitest describe that skips when live EmDash auth env is absent. */
export function describeLive(auth: LiveAuth | null): typeof describe {
	return auth ? describe : describe.skip;
}

export function collectionWithFields(
	slug: string,
	fields: LiveFieldSpec[],
	options?: { label?: string },
): ReturnType<typeof normalizeSchema>["collections"][number] {
	const normalized = normalizeSchema(
		defineSchema({
			collections: [
				defineCollection({
					slug,
					label: options?.label ?? `E2E ${slug}`,
					labelSingular: "Item",
					supports: ["drafts", "revisions"],
					fields: fields.map((f) =>
						defineField({
							slug: f.slug,
							label: f.label,
							type: "string",
							required: f.required ?? false,
							translatable: true,
							...(f.sortOrder !== undefined ? { sortOrder: f.sortOrder } : {}),
						}),
					),
				}),
			],
		}),
	).collections[0];
	if (!normalized) throw new Error("failed to normalize collection");
	return normalized;
}

export function tipWithCollection(
	base: SnapshotDocument,
	collection: ReturnType<typeof collectionWithFields>,
): SnapshotDocument {
	return buildSnapshot({
		collections: [...base.collections.filter((c) => c.slug !== collection.slug), collection].sort(
			(a, b) => a.slug.localeCompare(b.slug),
		),
		blockTypes: base.blockTypes,
		relations: base.relations,
		menus: base.menus ?? [],
	});
}

/**
 * Create a draft content entry via SchemaKit OpenAPI (not ContentPort — live seed only).
 */
export async function createEntry(
	liveAuth: LiveAuth,
	collection: string,
	body: {
		data: Record<string, unknown>;
		locale?: string;
		translationOf?: string;
		slug?: string;
	},
): Promise<{ id: string; _rev: string }> {
	const client = createSchemaKitClient({ baseUrl: liveAuth.baseUrl, token: liveAuth.token });
	const created = await client.POST("/_emdash/api/content/{collection}", {
		params: { path: { collection } },
		body: {
			status: "draft",
			data: body.data,
			...(body.locale !== undefined ? { locale: body.locale } : {}),
			...(body.translationOf !== undefined ? { translationOf: body.translationOf } : {}),
			...(body.slug !== undefined ? { slug: body.slug } : {}),
		} as never,
	});
	if (created.error || !created.data) {
		throw new Error(`createContent failed: ${JSON.stringify(created.error)}`);
	}
	const envelope = created.data as unknown as {
		data?: { item?: { id?: string }; _rev?: string };
		item?: { id?: string; _rev?: string };
		_rev?: string;
	};
	const payload = envelope.data ?? envelope;
	const item = (payload.item ?? {}) as { id?: string; _rev?: string };
	const id = typeof item.id === "string" ? item.id : "";
	const rev =
		typeof payload._rev === "string"
			? payload._rev
			: typeof item._rev === "string"
				? item._rev
				: "";
	if (!id) throw new Error("createContent returned no id");
	return { id, _rev: rev };
}
