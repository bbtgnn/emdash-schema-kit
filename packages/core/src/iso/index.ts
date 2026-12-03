/**
 * Isomorphic pure live→normalized + canonical JSON + EmDashAbsence (Node-free).
 * Plugin may import only this subpath (`@bbtgnn/emdash-schema-kit-core/iso`)
 * and must keep checksum adapters local (Web Crypto). Core uses Node crypto.
 */

export type {
	LiveBlockType,
	LiveCollection,
	LiveField,
	LiveMenu,
	LiveMenuItem,
	LiveSchemaPayload,
	NormalizedBlockType,
	NormalizedCollection,
	NormalizedField,
	NormalizedMenu,
	NormalizedMenuItem,
	NormalizedRelation,
	NormalizedSchema,
} from "../dsl/types.js";

export type { DriftObservation, DriftScope } from "./drift-observation.js";
export {
	COLLECTIONS_DRIFT_SCOPE,
	projectToScope,
	REST_LIVE_DRIFT_SCOPE,
} from "./drift-observation.js";
export { omitNullAbsences } from "./emdash-absence.js";
export { liveSchemaToNormalized } from "./live-to-normalized.js";
export { compare, nest, toWire } from "./menu-item-shape.js";
export { orderNormalizedSchema } from "./order-normalized.js";
export { serializeCanonical } from "./serialize.js";
export type { ComparableSnapshotBody } from "./snapshot-body.js";
export {
	comparableSnapshotBody,
	schemasEqualCanonical,
	snapshotBody,
	snapshotsEquivalent,
} from "./snapshot-body.js";
