import type { paths } from "@bbtgnn/emdash-schema-kit-openapi";
import createClient from "openapi-fetch";

export type SchemaKitClient = ReturnType<typeof createClient<paths>>;

export interface CreateSchemaKitClientOptions {
	baseUrl: string;
	token: string;
	/**
	 * Reserved: prefer resolveIdempotencyEnabled at apply/backfill call sites.
	 * Default false. Factory does not auto-attach keys (needs migration/step/entry context).
	 */
	idempotencyKeys?: boolean;
}

/**
 * Typed EmDash REST client factory (openapi-fetch + committed EmDash 1.6.0 OpenAPI types).
 */
export function createSchemaKitClient(options: CreateSchemaKitClientOptions): SchemaKitClient {
	return createClient<paths>({
		baseUrl: options.baseUrl,
		headers: {
			Authorization: `Bearer ${options.token}`,
		},
	});
}
