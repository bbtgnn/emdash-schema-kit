/**
 * Isomorphic pure live→normalized + canonical JSON + EmDashAbsence (Node-free).
 * Plugin may import only this subpath (`@bbtgnn/emdash-schema-kit-core/iso`)
 * and must keep checksum adapters local (Web Crypto). Core uses Node crypto.
 */

export type {
	LiveBlockType,
	LiveCollection,
	LiveField,
	LiveSchemaPayload,
	NormalizedBlockType,
	NormalizedCollection,
	NormalizedField,
	NormalizedSchema,
	NormalizedRelation,
} from "../dsl/types.js";

export { omitNullAbsences } from "./emdash-absence.js";
export { liveSchemaToNormalized } from "./live-to-normalized.js";
export { orderNormalizedSchema } from "./order-normalized.js";
export { serializeCanonical, sortKeysDeep } from "./serialize.js";
export type { ComparableSnapshotBody } from "./snapshot-body.js";
export {
	comparableSnapshotBody,
	schemasEqualCanonical,
	snapshotBody,
	snapshotsEquivalent,
} from "./snapshot-body.js";
