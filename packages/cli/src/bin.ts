#!/usr/bin/env node
import { createRequire } from "node:module";
import { getPackageName, type SnapshotDocument } from "@bbtgnn/emdash-schema-kit-core";
import { cac } from "cac";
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

const NOTES = `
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

Deploy sandwich (migrate --phase):
  --phase pre|post            Apply only pre (additive/backfill) or post (destructive)
                              pending migrations. Omit to apply all pending.
                              post fails if an earlier pre is still pending.

Large-site backfills (B2; default remains HTTP sequential):
  --backfill-mode http|batched   Or SCHEMA_KIT_BACKFILL_MODE (default http).
  --backfill-concurrency <n>     Or SCHEMA_KIT_BACKFILL_CONCURRENCY (batched; default 8).
  --backfill-page-size <n>       Or SCHEMA_KIT_BACKFILL_PAGE_SIZE (default 100).

Exit codes: 0 ok, 1 failure, 2 lock held, 3 approval-required (destructive gate).

Core package: ${getPackageName()}
`;

function asStringList(value: string | string[] | undefined): string[] {
	if (value === undefined) return [];
	return Array.isArray(value) ? value : [value];
}

async function main(): Promise<void> {
	const cli = cac("schema-kit");

	cli
		.command("generate", "Diff definitions vs snapshot and write a migration")
		.option("--root <path>", "Kit root directory")
		.option("--name <slug>", "Migration name slug")
		.option("--hints <json|path>", "Hints JSON or path")
		.option("--yes-destructive", "Confirm destructive ops at generate time")
		.option("--wip", "Create or rewrite the single WIP migration")
		.option("--approved-impact <json|path>", "Approved impact JSON or path")
		.option("--backfill-copy <coll:from:to>", "Copy backfill (repeatable)", {
			type: [],
		})
		.option("--backfill-set <coll:field=json>", "Set backfill (repeatable)", {
			type: [],
		})
		.option(
			"--backfill-migrate-blocks <coll[:blockTypeSlug]>",
			"migrateBlocks backfill (repeatable)",
			{
				type: [],
			},
		)
		.option("--replace-field <coll:old:new>", "Needs-data replacement slug (repeatable)", {
			type: [],
		})
		.action(async (options) => {
			const root = options.root as string | undefined;
			const name = options.name as string | undefined;
			const hints = options.hints as string | undefined;
			const yesDestructive = Boolean(options.yesDestructive);
			const wip = Boolean(options.wip);
			const approvedImpactRaw = options.approvedImpact as string | undefined;
			const backfillCopy = asStringList(options.backfillCopy as string | string[] | undefined);
			const backfillSet = asStringList(options.backfillSet as string | string[] | undefined);
			const backfillMigrateBlocks = asStringList(
				options.backfillMigrateBlocks as string | string[] | undefined,
			);
			const replaceField = asStringList(options.replaceField as string | string[] | undefined);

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
		});

	cli
		.command("finalize", "Finalize the WIP migration into a normal checksummed migration")
		.option("--root <path>", "Kit root directory")
		.option("--name <slug>", "Final migration name slug")
		.action(async (options) => {
			const root = options.root as string | undefined;
			const name = options.name as string | undefined;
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
		});

	cli
		.command("check", "Verify local snapshot integrity or remote drift")
		.option("--root <path>", "Kit root directory")
		.option("--local", "Compare definitions to committed snapshot")
		.option("--env <label>", "Compare live schema + ledger for an environment")
		.option(
			"--forbid-wip",
			"With --local: fail if any migration has wip: true (use on main / merge CI)",
		)
		.action(async (options) => {
			const root = options.root as string | undefined;
			const local = Boolean(options.local);
			const environment = options.env as string | undefined;
			const forbidWip = Boolean(options.forbidWip);

			if (local === Boolean(environment)) {
				console.error("check requires exactly one of --local or --env <label>");
				process.exit(1);
			}

			if (forbidWip && !local) {
				console.error("--forbid-wip only applies with check --local");
				process.exit(1);
			}

			if (local) {
				const result = await runCheckLocal({
					...(root !== undefined ? { root } : {}),
					...(forbidWip ? { forbidWip: true } : {}),
				});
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
		});

	cli
		.command("migrate", "Apply pending migrations to an environment")
		.option("--root <path>", "Kit root directory")
		.option("--env <label>", "Ledger environment label")
		.option("--wait", "Wait for the lease lock")
		.option("--holder-id <id>", "Lock holder id")
		.option("--approved-by <who>", "Human override after Environment gate")
		.option("--backup-ref <ref>", "Backup reference for destructive apply")
		.option("--staging-env <label>", "Staging ledger label (default: staging)")
		.option("--backfill-mode <http|batched>", "Backfill executor mode")
		.option("--backfill-concurrency <n>", "Batched backfill concurrency")
		.option("--backfill-page-size <n>", "Backfill list page size")
		.option("--phase <pre|post>", "Apply only pre or post pending migrations")
		.action(async (options) => {
			const environment = options.env as string | undefined;
			if (!environment) {
				console.error("migrate requires --env <label>");
				process.exit(1);
			}
			const phaseRaw = options.phase as string | undefined;
			if (phaseRaw !== undefined && phaseRaw !== "pre" && phaseRaw !== "post") {
				console.error("migrate --phase must be pre or post");
				process.exit(1);
			}
			const phase = phaseRaw as "pre" | "post" | undefined;
			const root = options.root as string | undefined;
			const holderId = options.holderId as string | undefined;
			const approvedBy = options.approvedBy as string | undefined;
			const backupRef = options.backupRef as string | undefined;
			const stagingEnv = options.stagingEnv as string | undefined;
			const backfillMode = options.backfillMode as string | undefined;
			const backfillConcurrency = options.backfillConcurrency as string | undefined;
			const backfillPageSize = options.backfillPageSize as string | undefined;
			const wait = Boolean(options.wait);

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
				...(phase !== undefined ? { phase } : {}),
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
		});

	cli
		.command("plan", "Read-only migration plan / drift report")
		.option("--root <path>", "Kit root directory")
		.option("--env <label>", "Ledger environment label")
		.option("--format <markdown|json>", "Output format", { default: "markdown" })
		.action(async (options) => {
			const environment = options.env as string | undefined;
			if (!environment) {
				console.error("plan requires --env <label>");
				process.exit(1);
			}
			const root = options.root as string | undefined;
			const formatRaw = (options.format as string | undefined) ?? "markdown";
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
		});

	cli.help((sections) => {
		const isRoot = sections.some((section) => section.body.includes("$ schema-kit <command>"));
		if (isRoot) {
			sections.push({ body: NOTES.trimEnd() });
		}
	});
	cli.version(VERSION);

	try {
		cli.parse(process.argv, { run: false });
		await cli.runMatchedCommand();
	} catch (err) {
		console.error(err instanceof Error ? err.message : String(err));
		process.exit(1);
	}
}

main().catch((err) => {
	console.error(err instanceof Error ? err.message : String(err));
	process.exit(1);
});
