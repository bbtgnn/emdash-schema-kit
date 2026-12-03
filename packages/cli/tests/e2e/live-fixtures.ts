import {
	defineCollection,
	defineField,
	defineSchema,
	normalizeSchema,
	type SnapshotDocument,
} from "@bbtgnn/emdash-schema-kit-core";
import { describe } from "vitest";
import { createSchemaKitClient } from "../../src/client.js";
import { createOpenApiContentPort } from "../../src/content/openapi.js";
import type { LiveAuth } from "./live-env.js";
import { tipSnapshot } from "./snapshot-fixture.js";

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
	return tipSnapshot(base, {
		collections: [...base.collections.filter((c) => c.slug !== collection.slug), collection].sort(
			(a, b) => a.slug.localeCompare(b.slug),
		),
	});
}

/** Create a draft content entry via ContentPort (OpenAPI adapter). */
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
	const content = createOpenApiContentPort(client);
	const created = await content.createContent({
		collection,
		data: body.data,
		status: "draft",
		...(body.locale !== undefined ? { locale: body.locale } : {}),
		...(body.translationOf !== undefined ? { translationOf: body.translationOf } : {}),
		...(body.slug !== undefined ? { slug: body.slug } : {}),
	});
	if (!created.id) throw new Error("createContent returned no id");
	return { id: created.id, _rev: created._rev };
}
