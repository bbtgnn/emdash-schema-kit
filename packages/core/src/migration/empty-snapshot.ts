import type { SnapshotDocument } from "../dsl/types.js";
import { buildSnapshot } from "../snapshot/build-snapshot.js";

export function emptySnapshot(): SnapshotDocument {
	return buildSnapshot({
		collections: [],
		blockTypes: [],
		relations: [],
		menus: [],
	});
}
