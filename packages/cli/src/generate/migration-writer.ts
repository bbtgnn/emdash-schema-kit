import { mkdir } from "node:fs/promises";
import { emitSeed, type SeedExtras } from "@bbtgnn/emdash-schema-kit-core";
import type { SchemaKitPaths } from "../fs/paths.js";
import { writeMigration, writeSeed, writeSnapshot } from "../fs/read-write.js";
import type { MigrationPlanResult } from "./migration-planner.js";

export type MigrationWriteInput = {
	paths: SchemaKitPaths;
	plan: Extract<MigrationPlanResult, { status: "ready" }>;
	seedExtras?: SeedExtras;
};

/**
 * Thin FS adapter behind {@link createGenerateSession} for a ready {@link MigrationPlanResult}.
 * No rewrite/block/destructive rules — only persistence + seed emit.
 */
export async function writeMigrationArtifacts(input: MigrationWriteInput): Promise<void> {
	const { paths, plan, seedExtras } = input;
	await mkdir(paths.migrationsDir, { recursive: true });
	await writeMigration(paths, plan.migration.id, plan.migration);
	await writeSnapshot(paths, plan.tipSnapshot);
	await writeSeed(paths, emitSeed(plan.tipSnapshot, seedExtras ?? {}));
}
