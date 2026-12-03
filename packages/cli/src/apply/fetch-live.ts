import type { DriftObservation, LiveMenu, LiveSchemaPayload } from "@bbtgnn/emdash-schema-kit-core";
import {
	liveSchemaToNormalized,
	projectToScope,
	REST_LIVE_DRIFT_SCOPE,
} from "@bbtgnn/emdash-schema-kit-core";
import type { SchemaKitClient } from "../client.js";

function unwrapItems<T>(envelope: unknown): T[] {
	if (!envelope || typeof envelope !== "object") {
		throw new Error("Expected list envelope object");
	}
	const root = envelope as Record<string, unknown>;
	const data = "data" in root ? root.data : root;
	if (!data || typeof data !== "object") {
		throw new Error("Expected list envelope data");
	}
	const record = data as Record<string, unknown>;
	if (Array.isArray(record.items)) return record.items as T[];
	if (Array.isArray(data)) return data as T[];
	throw new Error("Expected list envelope with data.items");
}

function unwrapResource<T extends Record<string, unknown>>(envelope: unknown): T {
	const data = unwrapDataish(envelope);
	if (data && typeof data === "object" && "item" in data) {
		return (data as { item: T }).item;
	}
	return data as T;
}

function unwrapDataish(envelope: unknown): unknown {
	if (!envelope || typeof envelope !== "object") return envelope;
	const root = envelope as Record<string, unknown>;
	return "data" in root ? root.data : root;
}

export type FetchLiveOptions = {
	/** Kit default locale — iso `pickMenuRows` prefers matching locale when names collide. */
	defaultLocale?: string;
};

/**
 * Fetch live collections (+ fields), block types, and menus via OpenAPI GET only (A-02).
 * Maps through `liveSchemaToNormalized`, then wraps a DriftObservation with
 * REST_LIVE_DRIFT_SCOPE. Plugin drift uses the same normalize path but
 * COLLECTIONS_DRIFT_SCOPE — scopes differ by design (menus in for CLI, out for plugin).
 */
export async function fetchLiveNormalized(
	client: SchemaKitClient,
	options: FetchLiveOptions = {},
): Promise<DriftObservation> {
	const collectionsRes = await client.GET("/_emdash/api/schema/collections");
	if (collectionsRes.error || !collectionsRes.data) {
		throw new Error("Failed to list collections from EmDash schema API");
	}
	const collectionItems = unwrapItems<Record<string, unknown> & { slug: string }>(
		collectionsRes.data,
	);

	const collections = [];
	for (const collection of collectionItems) {
		const fieldsRes = await client.GET("/_emdash/api/schema/collections/{slug}/fields", {
			params: { path: { slug: collection.slug } },
		});
		if (fieldsRes.error || !fieldsRes.data) {
			throw new Error(`Failed to list fields for collection ${collection.slug}`);
		}
		collections.push({
			...collection,
			fields: unwrapItems<Record<string, unknown>>(fieldsRes.data),
		});
	}

	const blockTypesRes = await client.GET("/_emdash/api/schema/block-types");
	if (blockTypesRes.error || !blockTypesRes.data) {
		throw new Error("Failed to list block types from EmDash schema API");
	}

	const blockTypes = unwrapItems<Record<string, unknown>>(blockTypesRes.data);

	const menusRes = await client.GET("/_emdash/api/menus");
	if (menusRes.error || !menusRes.data) {
		throw new Error("Failed to list menus from EmDash API");
	}
	const menuList = unwrapItems<Record<string, unknown> & { name: string }>(menusRes.data);
	const distinctNames = [...new Set(menuList.map((m) => m.name))];
	const menus: LiveMenu[] = [];
	for (const name of distinctNames) {
		const menuRes = await client.GET("/_emdash/api/menus/{name}", {
			params: { path: { name } },
		});
		if (menuRes.error || !menuRes.data) {
			throw new Error(`Failed to get menu ${name} from EmDash API`);
		}
		menus.push(unwrapResource<LiveMenu>(menuRes.data));
	}

	const live: LiveSchemaPayload = {
		collections: collections as LiveSchemaPayload["collections"],
		...(blockTypes.length > 0
			? { blockTypes: blockTypes as NonNullable<LiveSchemaPayload["blockTypes"]> }
			: {}),
		menus,
		...(options.defaultLocale !== undefined ? { defaultLocale: options.defaultLocale } : {}),
	};

	return {
		scope: REST_LIVE_DRIFT_SCOPE,
		normalized: projectToScope(liveSchemaToNormalized(live), REST_LIVE_DRIFT_SCOPE),
	};
}
