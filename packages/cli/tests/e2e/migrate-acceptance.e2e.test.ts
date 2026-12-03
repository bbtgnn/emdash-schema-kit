/**
 * M4 §8 acceptance e2e — gated on a live examples/site.
 *
 * Prereqs:
 *   cd examples/site
 *   RESET_DB=1 bash scripts/setup-noninteractive.sh   # if needed
 *   bash scripts/create-api-token.sh
 *   export EMDASH_URL=http://127.0.0.1:4321
 *   export EMDASH_TOKEN="$(cat .emdash-token)"
 *
 * Run:
 *   pnpm --filter @bbtgnn/emdash-schema-kit-cli exec vitest run tests/e2e/migrate-acceptance.e2e.test.ts
 */
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { runCheckEnv } from "../../src/check/run-check-env.js";
import { runMigrate } from "../../src/migrate/run-migrate.js";
import {
	authEnv,
	fetchLiveSnapshot,
	describeLive as liveDescribe,
	mutateAppliedMigrationChecksum,
	pluginClient,
	prepareBaselineWorkspace,
	prepareFreshApplyWorkspace,
	readLiveAuthFromEnv,
	uniqueEnv,
	writeKitRoot,
} from "./helpers.js";

const auth = readLiveAuthFromEnv();
const describeLive = liveDescribe(auth);

describeLive("M4 migrate acceptance e2e", () => {
	const liveAuth = auth as NonNullable<typeof auth>;

	it("baselines when ledger is empty and live ≡ snapshot (no REST creates)", async () => {
		const fixture = await prepareBaselineWorkspace(liveAuth);
		try {
			const result = await runMigrate({
				environment: fixture.environment,
				root: fixture.root,
				env: authEnv(liveAuth),
				holderId: `baseline-${randomUUID()}`,
			});
			expect(result.ok).toBe(true);
			if (!result.ok) return;
			expect(result.status).toBe("baselined");
			expect(result.baselinedMigrationIds).toContain(fixture.migrationId);
			expect(result.appliedMigrationIds).toEqual([]);

			const check = await runCheckEnv({
				environment: fixture.environment,
				root: fixture.root,
				env: authEnv(liveAuth),
			});
			expect(check).toEqual({ ok: true });

			const ledger = await pluginClient(liveAuth).ledgerGet({
				environment: fixture.environment,
			});
			expect(ledger.ok).toBe(true);
			if (!ledger.ok) return;
			expect(ledger.migrations.every((m) => m.status === "baselined")).toBe(true);
		} finally {
			await fixture.cleanup();
		}
	});

	it("fresh migrate applies safe sk_m4_* creates; check --env passes; idempotent re-run is noop", async () => {
		const fixture = await prepareFreshApplyWorkspace(liveAuth);
		try {
			const first = await runMigrate({
				environment: fixture.environment,
				root: fixture.root,
				env: authEnv(liveAuth),
				holderId: `fresh-${randomUUID()}`,
			});
			if (!first.ok) {
				expect.fail(`fresh migrate failed: ${first.code} — ${first.messages.join(" | ")}`);
			}
			expect(first.status).toBe("applied");
			expect(first.appliedMigrationIds).toEqual([fixture.migrationId]);

			const check = await runCheckEnv({
				environment: fixture.environment,
				root: fixture.root,
				env: authEnv(liveAuth),
			});
			if (!check.ok) {
				expect.fail(`check --env failed:\n${check.errors.join("\n")}`);
			}

			const second = await runMigrate({
				environment: fixture.environment,
				root: fixture.root,
				env: authEnv(liveAuth),
				holderId: `resume-${randomUUID()}`,
			});
			expect(second.ok).toBe(true);
			if (!second.ok) return;
			expect(second.status).toBe("noop");
			expect(second.appliedMigrationIds).toEqual([]);
		} finally {
			await fixture.cleanup();
		}
	});

	it("concurrent migrates: one applies (or noops), the other exits locked (code 2)", async () => {
		const liveSnap = await fetchLiveSnapshot(liveAuth);
		const { root, cleanup } = await writeKitRoot({
			snapshot: liveSnap,
			migrations: [],
		});
		const environment = uniqueEnv("m4_lock");
		const holderA = `lock-a-${randomUUID()}`;
		const holderB = `lock-b-${randomUUID()}`;
		const plugin = pluginClient(liveAuth);

		try {
			const acquired = await plugin.lockAcquire({ holderId: holderA, ttlMs: 60_000 });
			expect(acquired.ok).toBe(true);
			if (!acquired.ok || !acquired.acquired || typeof acquired.fenceToken !== "number") {
				expect.fail("Failed to acquire lock for concurrent scenario");
				return;
			}
			const fenceToken = acquired.fenceToken;

			try {
				const blocked = await runMigrate({
					environment,
					root,
					env: authEnv(liveAuth),
					holderId: holderB,
				});
				expect(blocked.ok).toBe(false);
				if (blocked.ok) return;
				expect(blocked.code).toBe("locked");
				expect(blocked.exitCode).toBe(2);

				// Second concurrent attempt while still held.
				const blockedAgain = await runMigrate({
					environment,
					root,
					env: authEnv(liveAuth),
					holderId: `lock-c-${randomUUID()}`,
				});
				expect(blockedAgain.ok).toBe(false);
				if (!blockedAgain.ok) {
					expect(blockedAgain.exitCode).toBe(2);
				}
			} finally {
				await plugin.lockRelease({ holderId: holderA, fenceToken });
			}

			const after = await runMigrate({
				environment,
				root,
				env: authEnv(liveAuth),
				holderId: holderB,
			});
			expect(after.ok).toBe(true);
			if (!after.ok) return;
			// Empty migrations + live≡snapshot + empty ledger → baseline/noop path.
			expect(["baselined", "noop"]).toContain(after.status);
		} finally {
			await cleanup();
		}
	});

	it("edited applied migration fails checksum on migrate and check --env", async () => {
		const fixture = await prepareFreshApplyWorkspace(liveAuth);
		try {
			const applied = await runMigrate({
				environment: fixture.environment,
				root: fixture.root,
				env: authEnv(liveAuth),
				holderId: `checksum-apply-${randomUUID()}`,
			});
			if (!applied.ok) {
				expect.fail(
					`checksum prep migrate failed: ${applied.code} — ${applied.messages.join(" | ")}`,
				);
			}

			await mutateAppliedMigrationChecksum(fixture.root, fixture.migrationId);

			const migrateFail = await runMigrate({
				environment: fixture.environment,
				root: fixture.root,
				env: authEnv(liveAuth),
				holderId: `checksum-migrate-${randomUUID()}`,
			});
			expect(migrateFail.ok).toBe(false);
			if (!migrateFail.ok) {
				expect(migrateFail.code).toBe("checksum");
				expect(migrateFail.exitCode).toBe(1);
			}

			const checkFail = await runCheckEnv({
				environment: fixture.environment,
				root: fixture.root,
				env: authEnv(liveAuth),
			});
			expect(checkFail.ok).toBe(false);
			if (!checkFail.ok) {
				expect(checkFail.errors.some((e) => /checksum/i.test(e))).toBe(true);
			}
		} finally {
			await fixture.cleanup();
		}
	});
});
