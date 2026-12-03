/**
 * M5 outside-kit drift e2e — gated on a live examples/site.
 *
 * Prereqs: same as migrate-acceptance.e2e.test.ts (EMDASH_URL + EMDASH_TOKEN).
 *
 * Run:
 *   pnpm --filter @bbtgnn/emdash-schema-kit-cli exec vitest run tests/e2e/drift-outside-kit.e2e.test.ts
 */
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { runCheckEnv } from "../../src/check/run-check-env.js";
import { runMigrate } from "../../src/migrate/run-migrate.js";
import {
	authEnv,
	describeLive as liveDescribe,
	mutateLiveAddField,
	prepareFreshApplyWorkspace,
	readLiveAuthFromEnv,
} from "./helpers.js";

const auth = readLiveAuthFromEnv();
const describeLive = liveDescribe(auth);

describeLive("M5 outside-kit drift e2e", () => {
	const liveAuth = auth as NonNullable<typeof auth>;

	it("after migrate+check ok, live field mutate makes check --env fail with named line", async () => {
		const fixture = await prepareFreshApplyWorkspace(liveAuth);
		try {
			const migrated = await runMigrate({
				environment: fixture.environment,
				root: fixture.root,
				env: authEnv(liveAuth),
				holderId: `m5-drift-migrate-${randomUUID()}`,
			});
			if (!migrated.ok) {
				expect.fail(`migrate failed: ${migrated.code} — ${migrated.messages.join(" | ")}`);
			}

			const checkOk = await runCheckEnv({
				environment: fixture.environment,
				root: fixture.root,
				env: authEnv(liveAuth),
			});
			if (!checkOk.ok) {
				expect.fail(`pre-mutate check --env failed:\n${checkOk.errors.join("\n")}`);
			}

			const fieldSlug = `sk_drift_${randomUUID().replace(/-/g, "").slice(0, 8)}`;
			await mutateLiveAddField(liveAuth, fixture.collectionSlug, fieldSlug);

			const checkFail = await runCheckEnv({
				environment: fixture.environment,
				root: fixture.root,
				env: authEnv(liveAuth),
			});
			expect(checkFail.ok).toBe(false);
			if (!checkFail.ok) {
				const joined = checkFail.errors.join("\n");
				expect(joined).toMatch(/field added:/);
				expect(joined).toContain(`field added: ${fixture.collectionSlug}.${fieldSlug}`);
			}
		} finally {
			await fixture.cleanup();
		}
	});
});
