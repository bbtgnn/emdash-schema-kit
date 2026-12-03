export {
	type BlockVersionScenario,
	buildBlockVersionScenario,
	disposableBlockSlug,
	migrateBlocksMapModuleSource,
	tipWithBlockAndCollection,
} from "./block-version-scenario.js";
export {
	buildExpandCopyContractScenario,
	type ExpandCopyContractField,
	type ExpandCopyContractScenario,
} from "./expand-copy-contract-scenario.js";

export {
	buildSafeMigration,
	prepareBaselineWorkspace,
	prepareFreshApplyWorkspace,
	writeKitRoot,
} from "./kit-workspace.js";
export {
	authEnv,
	disposableCollectionSlug,
	fetchLiveSnapshot,
	type LiveAuth,
	pluginClient,
	readLiveAuthFromEnv,
	uniqueEnv,
} from "./live-env.js";

export {
	collectionWithFields,
	createEntry,
	describeLive,
	type LiveFieldSpec,
	seedPublishedEnFr,
	tipWithCollection,
} from "./live-fixtures.js";
export { mutateAppliedMigrationChecksum, mutateLiveAddField } from "./live-mutations.js";
export { addDisposableCollection, tipSnapshot } from "./snapshot-fixture.js";
