#!/usr/bin/env node
import { createRequire } from "node:module";
import { getPackageName, type SnapshotDocument } from "@bbtgnn/emdash-schema-kit-core";
import { runCheckEnv } from "./check/run-check-env.js";
import { runCheckLocal } from "./check/run-check-local.js";
import { runFinalize } from "./finalize/run-finalize.js";
import { loadSnapshotFromDefinitions } from "./fs/load-definitions.js";
import type { ApprovedImpactInput } from "./generate/confirm-destructive.js";
import { parseApprovedImpact } from "./generate/parse-approved-impact.js";
import { runGenerate } from "./generate/run-generate.js";
import { runMigrate } from "./migrate/run-migrate.js";
import { runPlan } from "./plan/run-plan.js";

const VERSION = (createRequire(import.meta.url)("../package.json") as { version: string }).version;

const help = `schema-kit ${VERSION}

Usage:
  schema-kit --help
  schema-kit --version
  schema-kit generate [--wip] [--name <slug>] [--hints <json|path>] [--yes-destructive]
                 [--approved-impact <json|path>] [--root <path>]
                 [--backfill-copy <coll>:<from>:<to>]…
                 [--backfill-set <coll>:<field>=<json>]…
                 [--backfill-migrate-blocks <coll>[:blockTypeSlug]]…
                 [--replace-field <coll>:<old>:<new>]…
  schema-kit finalize [--name <slug>] [--root <path>]
  schema-kit check --local [--root <path>]
  schema-kit check --env <label> [--root <path>]
  schema-kit migrate --env <label> [--root <path>] [--wait] [--holder-id <id>]
                 [--approved-by <who>] [--backup-ref <ref>] [--staging-env <label>]
                 [--backfill-mode http|batched] [--backfill-concurrency <n>]
                 [--backfill-page-size <n>]
  schema-kit plan --env <label> [--root <path>] [--format markdown|json]

Auth for migrate / check --env / plan --env: EMDASH_URL + EMDASH_TOKEN.
--env is the ledger environment label (e.g. local, staging, production), not the URL.
plan is read-only and exits 0 when a report is rendered (even with drift).

WIP generate / finalize:
  --wip                         Create or rewrite the single WIP migration (wip: true).
                                Repeated --wip replaces that WIP in place (does not stack).
                                Plain generate is blocked while a WIP exists.
  finalize [--name <slug>]      Strip wip, rename to a normal migration id (default
                                schema_change, stamp preserved), rechecksum.

Generate backfills (M7 / B1):
  --backfill-copy / --backfill-set   Attach/emit backfill steps (repeatable).
  --backfill-migrate-blocks         Content migrateBlocks step (not auto-emitted).
  --replace-field                   Replacement slug for needs-data expand rewrite.
  Hints JSON may include backfills[] / dataPreconditions[] / replacements{}.
  Same-snapshot + backfill flags emits a backfill-only migration (rename recipe).
  needs-data flips rewrite to expand→backfill→contract when backfills cover them
  (EmDash never unlocks in-place required/unique/translatable→false via PUT).
  Block activate plans record deferredMigrateBlocks notes; migrate is opt-in.

Destructive migrate:
  --backup-ref / BACKUP_REF   Required for any destructive apply (auto or human).
  --approved-by <who>         Human override after Environment gate; bypasses failed
                              auto P-03 checks #1–#4. Still requires backup-ref.
                              Does NOT bypass production staging rehearsal.
  --staging-env <label>       Staging ledger label (default: staging).
  STAGING_EMDASH_URL/TOKEN    Staging plugin auth for production rehearsal.

Large-site backfills (B2; default remains HTTP sequential):
  --backfill-mode http|batched   Or SCHEMA_KIT_BACKFILL_MODE (default http).
  --backfill-concurrency <n>     Or SCHEMA_KIT_BACKFILL_CONCURRENCY (batched; default 8).
  --backfill-page-size <n>       Or SCHEMA_KIT_BACKFILL_PAGE_SIZE (default 100).

Exit codes: 0 ok, 1 failure, 2 lock held, 3 approval-required (destructive gate).

Core package: ${getPackageName()}
`;

function readFlag(args: string[], name: string): string | undefined {
	const idx = args.indexOf(name);
	if (idx >= 0 && args[idx + 1]) return args[idx + 1];
	return undefined;
}

function readRepeatableFlag(args: string[], name: string): string[] {
	const values: string[] = [];
	for (let i = 0; i < args.length; i++) {
		const next = args[i + 1];
		if (args[i] === name && next) {
			values.push(next);
			i += 1;
		}
	}
	return values;
}

function hasFlag(args: string[], name: string): boolean {
	return args.includes(name);
}

async function main() {
	const args = process.argv.slice(2);

	if (args.length === 0 || hasFlag(args, "--help") || hasFlag(args, "-h")) {
		console.log(help);
		process.exit(0);
	}

	if (hasFlag(args, "--version") || hasFlag(args, "-v")) {
		console.log(VERSION);
		process.exit(0);
	}

	const root = readFlag(args, "--root");

	if (args[0] === "generate") {
		const name = readFlag(args, "--name");
		const hints = readFlag(args, "--hints");
		const yesDestructive = hasFlag(args, "--yes-destructive");
		const wip = hasFlag(args, "--wip");
		const approvedImpactRaw = readFlag(args, "--approved-impact");
		const backfillCopy = readRepeatableFlag(args, "--backfill-copy");
		const backfillSet = readRepeatableFlag(args, "--backfill-set");
		const backfillMigrateBlocks = readRepeatableFlag(args, "--backfill-migrate-blocks");
		const replaceField = readRepeatableFlag(args, "--replace-field");

		let targetSnapshot: SnapshotDocument;
		try {
			targetSnapshot = await loadSnapshotFromDefinitions(root ?? process.cwd());
		} catch (err) {
			console.error(err instanceof Error ? err.message : String(err));
			process.exit(1);
		}

		let approvedImpact: ApprovedImpactInput[] | undefined;
		if (approvedImpactRaw) {
			approvedImpact = await parseApprovedImpact(approvedImpactRaw, root ?? process.cwd());
		}

		const result = await runGenerate({
			...(root !== undefined ? { root } : {}),
			...(name !== undefined ? { name } : {}),
			...(hints !== undefined ? { hints } : {}),
			yesDestructive,
			wip,
			...(approvedImpact !== undefined ? { approvedImpact } : {}),
			...(backfillCopy.length > 0 ? { backfillCopy } : {}),
			...(backfillSet.length > 0 ? { backfillSet } : {}),
			...(backfillMigrateBlocks.length > 0 ? { backfillMigrateBlocks } : {}),
			...(replaceField.length > 0 ? { replaceField } : {}),
			targetSnapshot,
		});

		if (!result.ok) {
			for (const line of result.messages) {
				console.error(line);
			}
			process.exit(1);
		}
		if (result.message) {
			console.log(result.message);
		} else if (result.status === "written" && result.migrationId) {
			console.log(`Wrote migration ${result.migrationId}`);
		}
		if (result.ok && result.deferredMigrateBlocks?.length) {
			for (const note of result.deferredMigrateBlocks) {
				console.log(`deferred-migrate-blocks ${note.blockTypeSlug}: ${note.message}`);
			}
		}
		process.exit(0);
	}

	if (args[0] === "finalize") {
		const name = readFlag(args, "--name");
		const result = await runFinalize({
			...(root !== undefined ? { root } : {}),
			...(name !== undefined ? { name } : {}),
		});
		if (!result.ok) {
			for (const line of result.messages) {
				console.error(line);
			}
			process.exit(1);
		}
		if (result.previousId === result.migrationId) {
			console.log(`Finalized migration ${result.migrationId}`);
		} else {
			console.log(`Finalized migration ${result.previousId} → ${result.migrationId}`);
		}
		process.exit(0);
	}

	if (args[0] === "check" && hasFlag(args, "--local")) {
		const result = await runCheckLocal(root !== undefined ? { root } : {});
		for (const line of result.notices ?? []) {
			console.log(line);
		}
		if (!result.ok) {
			for (const line of result.errors) {
				console.error(line);
			}
			process.exit(1);
		}
		console.log("check --local: ok");
		process.exit(0);
	}

	if (args[0] === "check" && hasFlag(args, "--env")) {
		const environment = readFlag(args, "--env");
		if (!environment) {
			console.error("check --env requires an environment label");
			process.exit(1);
		}
		const result = await runCheckEnv({
			environment,
			...(root !== undefined ? { root } : {}),
		});
		if (!result.ok) {
			for (const line of result.errors) {
				console.error(line);
			}
			process.exit(1);
		}
		console.log(`check --env ${environment}: ok`);
		process.exit(0);
	}

	if (args[0] === "migrate") {
		const environment = readFlag(args, "--env");
		if (!environment) {
			console.error("migrate requires --env <label>");
			process.exit(1);
		}
		const holderId = readFlag(args, "--holder-id");
		const approvedBy = readFlag(args, "--approved-by");
		const backupRef = readFlag(args, "--backup-ref");
		const stagingEnv = readFlag(args, "--staging-env");
		const backfillMode = readFlag(args, "--backfill-mode");
		const backfillConcurrency = readFlag(args, "--backfill-concurrency");
		const backfillPageSize = readFlag(args, "--backfill-page-size");
		const wait = hasFlag(args, "--wait");
		const result = await runMigrate({
			environment,
			...(root !== undefined ? { root } : {}),
			...(holderId !== undefined ? { holderId } : {}),
			...(approvedBy !== undefined ? { approvedBy } : {}),
			...(backupRef !== undefined ? { backupRef } : {}),
			...(stagingEnv !== undefined ? { stagingEnv } : {}),
			...(backfillMode !== undefined ? { backfillMode } : {}),
			...(backfillConcurrency !== undefined ? { backfillConcurrency } : {}),
			...(backfillPageSize !== undefined ? { backfillPageSize } : {}),
			wait,
		});
		if (!result.ok) {
			for (const line of result.messages) {
				console.error(line);
			}
			process.exit(result.exitCode);
		}
		for (const line of result.messages) {
			console.log(line);
		}
		if (result.messages.length === 0) {
			console.log(`migrate --env ${environment}: ${result.status}`);
		}
		process.exit(0);
	}

	if (args[0] === "plan") {
		const environment = readFlag(args, "--env");
		if (!environment) {
			console.error("plan requires --env <label>");
			process.exit(1);
		}
		const formatRaw = readFlag(args, "--format") ?? "markdown";
		if (formatRaw !== "markdown" && formatRaw !== "json") {
			console.error("plan --format must be markdown or json");
			process.exit(1);
		}
		const result = await runPlan({
			environment,
			...(root !== undefined ? { root } : {}),
			format: formatRaw,
			kitVersion: VERSION,
		});
		if (!result.ok) {
			for (const line of result.errors) {
				console.error(line);
			}
			process.exit(result.exitCode);
		}
		process.stdout.write(formatRaw === "json" ? result.json : result.markdown);
		process.exit(0);
	}

	console.log(help);
	process.exit(0);
}

main().catch((err) => {
	console.error(err instanceof Error ? err.message : String(err));
	process.exit(1);
});
