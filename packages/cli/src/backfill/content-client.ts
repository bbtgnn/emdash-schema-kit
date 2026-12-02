import type { SchemaKitClient } from "../client.js";
import { createOpenApiContentPort } from "../content/openapi.js";
import type { BackfillContentClient } from "./types.js";

/**
 * Wire ContentPort (OpenAPI adapter) for backfill runner + preconditions.
 * Always includes getContent so translation groups work (M7).
 */
export function createBackfillContentClient(client: SchemaKitClient): BackfillContentClient {
	return createOpenApiContentPort(client);
}
