import type { paths } from "@emdash-schema-kit/openapi";
import createClient from "openapi-fetch";

export type SchemaKitClient = ReturnType<typeof createClient<paths>>;

export interface CreateSchemaKitClientOptions {
	baseUrl: string;
	token: string;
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
