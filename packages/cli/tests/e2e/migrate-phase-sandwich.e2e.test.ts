/**
 * Live migrate --phase sandwich e2e — gated on a live examples/site.
 *
 * Prereqs:
 *   export EMDASH_URL=http://127.0.0.1:4321
 *   export EMDASH_TOKEN=…
 *
 * Run:
 *   pnpm --filter @bbtgnn/emdash-schema-kit-cli exec vitest run tests/e2e/migrate-phase-sandwich.e2e.test.ts
 *
 * Skips cleanly when EMDASH_URL / EMDASH_TOKEN are absent (CI without secrets).
 */
import { randomUUID } from "node:crypto";
import {
	buildMigration,
	buildSnapshot,
	defineCollection,
	defineField,
	defineSchema,
	type MigrationDocument,
	normalizeSchema,
	planMigration,
	type SnapshotDocument,
} from "@bbtgnn/emdash-schema-kit-core";
import { describe, expect, it } from "vitest";
import { runCheckEnv } from "../../src/check/run-check-env.js";
import { runMigrate } from "../../src/migrate/run-migrate.js";
import {
	authEnv,
	disposableCollectionSlug,
	fetchLiveSnapshot,
	type LiveAuth,
	pluginClient,
	readLiveAuthFromEnv,
	uniqueEnv,
	writeKitRoot,
} from "./helpers.js";

const auth = readLiveAuthFromEnv();
const describeLive = auth ? describe : describe.skip;

function collectionWithFields(
	slug: string,
	fields: Array<{ slug: string; label: string; sortOrder?: number }>,
): ReturnType<typeof normalizeSchema>["collections"][number] {
	const normalized = normalizeSchema(
		defineSchema({
			collections: [
				defineCollection({
					slug,
					label: `Phase sandwich ${slug}`,
					labelSingular: "Item",
					supports: ["drafts", "revisions"],
					fields: fields.map((f) =>
						defineField({
							slug: f.slug,
							label: f.label,
							type: "string",
							required: false,
							translatable: true,
							...(f.sortOrder !== undefined ? { sortOrder: f.sortOrder } : {}),
						}),
					),
				}),
			],
		}),
	).collections[0];
	if (!normalized) throw new Error("failed to normalize collection");
	return normalized;
}

function tipWithCollection(
	base: SnapshotDocument,
	collection: ReturnType<typeof collectionWithFields>,
): SnapshotDocument {
	return buildSnapshot({
		collections: [...base.collections.filter((c) => c.slug !== collection.slug), collection].sort(
			(a, b) => a.slug.localeCompare(b.slug),
		),
		blockTypes: base.blockTypes,
		relations: base.relations,
	});
}

async function buildRenameSandwichKit(liveAuth: LiveAuth): Promise<{
	root: string;
	cleanup: () => Promise<void>;
	environment: string;
	expandId: string;
	backfillId: string;
	contractId: string;
	suffix: string;
}> {
	const liveFrom = await fetchLiveSnapshot(liveAuth);
	const suffix = randomUUID().replace(/-/g, "").slice(0, 10);
	const collectionSlug = disposableCollectionSlug(`phase_${suffix}`);
	const environment = uniqueEnv("phase_sandwich");

	const withBoth = tipWithCollection(
		liveFrom,
		collectionWithFields(collectionSlug, [
			{ slug: "old_title", label: "Old title" },
			{ slug: "new_title", label: "New title" },
		]),
	);
	// After deleteField, EmDash keeps new_title.sortOrder=1 (normalize always
	// assigns declaration index — patch after normalize so contract tip matches live).
	const newOnlyCollection = collectionWithFields(collectionSlug, [
		{ slug: "new_title", label: "New title" },
	]);
	const newTitleField = newOnlyCollection.fields.find((f) => f.slug === "new_title");
	if (newTitleField) newTitleField.sortOrder = 1;
	const withNewOnly = tipWithCollection(liveFrom, newOnlyCollection);

	const expandId = `20260101120000_sk_phase_expand_${suffix}`;
	const expandMig = buildMigration({
		id: expandId,
		from: liveFrom,
		to: withBoth,
		ops: planMigration(liveFrom, withBoth).ops,
		deferredContract: [
			{
				kind: "field",
				target: { collection: collectionSlug, slug: "old_title" },
				message: "After backfill from old_title to new_title, delete field old_title.",
			},
		],
	});

	const backfillId = `20260101120100_sk_phase_copy_${suffix}`;
	const backfillMig = buildMigration({
		id: backfillId,
		from: withBoth,
		to: withBoth,
		ops: [],
		backfills: [
			{
				id: "copy_old_to_new",
				collection: collectionSlug,
				kind: "copy",
				fromField: "old_title",
				toField: "new_title",
			},
		],
	});

	const contractOps = planMigration(withBoth, withNewOnly).ops;
	const deleteIndex = Math.max(
		0,
		contractOps.findIndex((o) => o.op === "deleteField"),
	);
	const contractId = `20260101120200_sk_phase_contract_${suffix}`;
	const contractMig: MigrationDocument = buildMigration({
		id: contractId,
		from: withBoth,
		to: withNewOnly,
		ops: contractOps,
		expandsFrom: [expandId],
		approval: {
			confirmedAt: "2026-01-01T00:00:00.000Z",
			confirmedBy: "phase-sandwich-e2e",
			impact: [
				{
					opIndex: deleteIndex,
					op: "deleteField",
					target: { collection: collectionSlug, field: "old_title" },
					maxNonEmptyValues: 0,
				},
			],
		},
	});

	const kit = await writeKitRoot({
		snapshot: withNewOnly,
		migrations: [expandMig, backfillMig, contractMig],
	});

	return {
		root: kit.root,
		cleanup: kit.cleanup,
		environment,
		expandId,
		backfillId,
		contractId,
		suffix,
	};
}

describe("migrate --phase sandwich e2e gate", () => {
	it("skips cleanly when live auth env is absent", () => {
		if (!auth) {
			expect(auth).toBeNull();
		} else {
			expect(auth.baseUrl.length).toBeGreaterThan(0);
			expect(auth.token.length).toBeGreaterThan(0);
		}
	});
});

describeLive("migrate --phase sandwich e2e", () => {
	const liveAuth = auth as NonNullable<typeof auth>;

	it("post while pre still pending fails with run --phase pre first", async () => {
		const fixture = await buildRenameSandwichKit(liveAuth);
		const env = authEnv(liveAuth);
		try {
			const blocked = await runMigrate({
				environment: fixture.environment,
				root: fixture.root,
				env,
				holderId: `phase-post-blocked-${fixture.suffix}`,
				phase: "post",
			});
			expect(blocked.ok).toBe(false);
			if (blocked.ok) return;
			expect(blocked.code).toBe("usage");
			expect(blocked.exitCode).toBe(1);
			expect(blocked.message).toMatch(/run --phase pre first/);

			const ledger = await pluginClient(liveAuth).ledgerGet({
				environment: fixture.environment,
			});
			expect(ledger.ok).toBe(true);
			if (!ledger.ok) return;
			expect(ledger.migrations).toHaveLength(0);
		} finally {
			await fixture.cleanup();
		}
	}, 180_000);

	it("pre → deploy noop → post applies contract; check --env ok; empty pre noops", async () => {
		const fixture = await buildRenameSandwichKit(liveAuth);
		const env = authEnv(liveAuth);
		const plugin = pluginClient(liveAuth);

		try {
			const pre = await runMigrate({
				environment: fixture.environment,
				root: fixture.root,
				env,
				holderId: `phase-pre-${fixture.suffix}`,
				phase: "pre",
			});
			if (!pre.ok) {
				expect.fail(`phase pre failed: ${pre.code} — ${pre.messages.join(" | ")}`);
			}
			expect(pre.status).toBe("applied");
			expect(pre.appliedMigrationIds).toEqual([fixture.expandId, fixture.backfillId]);

			const ledgerAfterPre = await plugin.ledgerGet({ environment: fixture.environment });
			expect(ledgerAfterPre.ok).toBe(true);
			if (!ledgerAfterPre.ok) return;
			expect(ledgerAfterPre.migrations.map((m) => m.id)).toEqual([
				fixture.expandId,
				fixture.backfillId,
			]);
			expect(ledgerAfterPre.migrations.every((m) => m.status === "applied")).toBe(true);
			expect(ledgerAfterPre.migrations.some((m) => m.id === fixture.contractId)).toBe(false);

			// Mid-sandwich deploy: CI/CD would ship the Worker/app here. No-op marker only.
			const deployMarker = `deploy-noop-${fixture.suffix}`;
			expect(deployMarker.length).toBeGreaterThan(0);

			const post = await runMigrate({
				environment: fixture.environment,
				root: fixture.root,
				env,
				holderId: `phase-post-${fixture.suffix}`,
				phase: "post",
				backupRef: `phase-sandwich-backup-${fixture.suffix}`,
				approvedBy: "phase-sandwich-e2e",
			});
			if (!post.ok) {
				expect.fail(`phase post failed: ${post.code} — ${post.messages.join(" | ")}`);
			}
			expect(post.status).toBe("applied");
			expect(post.appliedMigrationIds).toEqual([fixture.contractId]);

			const ledgerAfterPost = await plugin.ledgerGet({ environment: fixture.environment });
			expect(ledgerAfterPost.ok).toBe(true);
			if (!ledgerAfterPost.ok) return;
			expect(ledgerAfterPost.migrations.map((m) => m.id)).toEqual([
				fixture.expandId,
				fixture.backfillId,
				fixture.contractId,
			]);
			expect(ledgerAfterPost.migrations.every((m) => m.status === "applied")).toBe(true);

			const check = await runCheckEnv({
				environment: fixture.environment,
				root: fixture.root,
				env,
			});
			if (!check.ok) {
				expect.fail(`check --env failed:\n${check.errors.join("\n")}`);
			}

			const emptyPre = await runMigrate({
				environment: fixture.environment,
				root: fixture.root,
				env,
				holderId: `phase-pre-empty-${fixture.suffix}`,
				phase: "pre",
			});
			expect(emptyPre.ok).toBe(true);
			if (!emptyPre.ok) return;
			expect(emptyPre.status).toBe("noop");
			expect(emptyPre.appliedMigrationIds).toEqual([]);
			expect(emptyPre.messages.some((m) => /no pending work/i.test(m))).toBe(true);
		} finally {
			await fixture.cleanup();
		}
	}, 180_000);
});
