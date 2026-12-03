import { randomUUID } from "node:crypto";
import { type SnapshotDocument, buildSnapshot } from "@bbtgnn/emdash-schema-kit-core";
import { fetchLiveNormalized } from "../../src/apply/fetch-live.js";
import { createSchemaKitClient } from "../../src/client.js";
import { createPluginClient } from "../../src/plugin/plugin-client.js";

export type LiveAuth = {
	baseUrl: string;
	token: string;
};

export function readLiveAuthFromEnv(env: NodeJS.ProcessEnv = process.env): LiveAuth | null {
	const baseUrl = env.EMDASH_URL?.trim();
	const token = env.EMDASH_TOKEN?.trim();
	if (!baseUrl || !token) return null;
	return { baseUrl, token };
}

export function uniqueEnv(prefix: string): string {
	return `${prefix}_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}`;
}

export function disposableCollectionSlug(suffix: string): string {
	// EmDash collection slugs are typically snake_case; keep under length limits.
	const slug = `sk_m4_${suffix}`.replace(/[^a-z0-9_]/g, "_").slice(0, 48);
	return slug.endsWith("_") ? `${slug}x` : slug;
}

export async function fetchLiveSnapshot(auth: LiveAuth): Promise<SnapshotDocument> {
	const client = createSchemaKitClient({ baseUrl: auth.baseUrl, token: auth.token });
	const live = await fetchLiveNormalized(client);
	return buildSnapshot(live.normalized);
}

export function authEnv(auth: LiveAuth): NodeJS.ProcessEnv {
	return {
		...process.env,
		EMDASH_URL: auth.baseUrl,
		EMDASH_TOKEN: auth.token,
	};
}

export function pluginClient(auth: LiveAuth) {
	return createPluginClient({ baseUrl: auth.baseUrl, token: auth.token });
}
