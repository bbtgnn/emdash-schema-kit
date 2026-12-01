import type { SchemaKitClient } from "../client.js";
import { compareContent } from "../content/compare-content.js";
import { getContent } from "../content/get-content.js";
import { listContent } from "../content/list-content.js";
import { publishContent } from "../content/publish-content.js";
import { listTranslations } from "../content/translations.js";
import { updateContent } from "../content/update-content.js";
import type { BackfillContentClient } from "./types.js";

/**
 * Wire all content helpers used by backfill runner + preconditions.
 * Always includes getContent so translation groups work (M7).
 */
export function createBackfillContentClient(client: SchemaKitClient): BackfillContentClient {
	return {
		listContent: (params) => listContent(client, params),
		getContent: (params) => getContent(client, params),
		updateContent: (params) => updateContent(client, params),
		publishContent: (params) => publishContent(client, params),
		compareContent: (params) => compareContent(client, params),
		listTranslations: (params) => listTranslations(client, params),
	};
}
