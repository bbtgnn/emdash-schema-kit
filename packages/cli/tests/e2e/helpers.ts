export { addDisposableCollection, tipSnapshot } from "./snapshot-fixture.js";

export {
	type LiveAuth,
	authEnv,
	disposableCollectionSlug,
	fetchLiveSnapshot,
	pluginClient,
	readLiveAuthFromEnv,
	uniqueEnv,
} from "./live-env.js";

export {
	buildSafeMigration,
	prepareBaselineWorkspace,
	prepareFreshApplyWorkspace,
	writeKitRoot,
} from "./kit-workspace.js";

export { mutateAppliedMigrationChecksum, mutateLiveAddField } from "./live-mutations.js";

export {
	collectionWithFields,
	createEntry,
	describeLive,
	type LiveFieldSpec,
	seedPublishedEnFr,
	tipWithCollection,
} from "./live-fixtures.js";

export {
	buildExpandCopyContractScenario,
	type ExpandCopyContractField,
	type ExpandCopyContractScenario,
} from "./expand-copy-contract-scenario.js";

export {
	buildBlockVersionScenario,
	type BlockVersionScenario,
	disposableBlockSlug,
	migrateBlocksMapModuleSource,
	tipWithBlockAndCollection,
} from "./block-version-scenario.js";
