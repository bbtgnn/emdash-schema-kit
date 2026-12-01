import {
	buildSnapshot,
	checksumMigrationBody,
	defineCollection,
	defineField,
	defineSchema,
	type MigrationDocument,
	normalizeSchema,
} from "@bbtgnn/emdash-schema-kit-core";
import { describe, expect, it, vi } from "vitest";
import type { ListContentClient } from "../../src/content/list-content.js";
import { resolvePaths } from "../../src/fs/paths.js";
import { writeMigration } from "../../src/fs/read-write.js";
import { runPlan } from "../../src/plan/run-plan.js";
import type { PluginClient } from "../../src/plugin/plugin-client.js";
import { createTempWorkspace, seedWorkspace } from "../helpers/workspace.js";

function migration(id: string, ops: MigrationDocument["ops"] = []): MigrationDocument {
	const body = {
		format: "emdash-schema-kit.migration" as const,
		formatVersion: 1 as const,
		id,
		fromSnapshot: "sha256:from",
		toSnapshot: "sha256:to",
		destructive: ops.some((o) => o.class === "destructive"),
		ops,
	};
	return { ...body, checksum: checksumMigrationBody(body) };
}

function mockPlugin(ledger: {
	migrations: Array<{
		id: string;
		checksum: string;
		status: "applied" | "failed" | "baselined";
	}>;
}): PluginClient {
	return {
		ledgerGet: async () => ({
			ok: true as const,
			migrations: ledger.migrations.map((m) => ({
				...m,
				appliedAt: "2026-01-01T00:00:00.000Z",
				environment: "staging",
				lastError: null,
			})),
			steps: [],
		}),
		lockAcquire: async () => ({
			ok: false as const,
			error: { code: "HTTP_ERROR", message: "n/a" },
		}),
		lockRenew: async () => ({ ok: false as const, error: { code: "HTTP_ERROR", message: "n/a" } }),
		lockRelease: async () => ({
			ok: false as const,
			error: { code: "HTTP_ERROR", message: "n/a" },
		}),
		lockStatus: async () => ({
			ok: false as const,
			error: { code: "HTTP_ERROR", message: "n/a" },
		}),
		ledgerRecordMigration: async () => ({
			ok: false as const,
			error: { code: "HTTP_ERROR", message: "n/a" },
		}),
		ledgerRecordStep: async () => ({
			ok: false as const,
			error: { code: "HTTP_ERROR", message: "n/a" },
		}),
		drift: async () => ({ ok: true as const, equal: true }),
	};
}

describe("runPlan", () => {
	it("reports pending migrations, checksum, and drift in markdown", async () => {
		const snapshot = buildSnapshot(
			normalizeSchema(
				defineSchema({
					collections: [
						defineCollection({
							slug: "posts",
							label: "Posts",
							fields: [defineField({ slug: "title", label: "Title", type: "string" })],
						}),
					],
				}),
			),
		);
		const live = normalizeSchema(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [
							defineField({ slug: "title", label: "Title", type: "string" }),
							defineField({ slug: "body", label: "Body", type: "string" }),
						],
					}),
				],
			}),
		);

		const postsCollection = snapshot.collections.find((c) => c.slug === "posts");
		expect(postsCollection).toBeDefined();
		if (!postsCollection) return;

		const applied = migration("20260101000000_a", [
			{
				op: "createCollection",
				class: "safe",
				collection: postsCollection,
			},
		]);
		const pending = migration("20260102000000_b", [
			{
				op: "createField",
				class: "safe",
				collectionSlug: "posts",
				field: {
					slug: "body",
					label: "Body",
					type: "string",
					required: false,
					unique: false,
					searchable: true,
					indexed: false,
					translatable: true,
					sortOrder: 1,
					defaultValue: null,
					validation: null,
					options: null,
					widget: null,
				},
			},
		]);

		const { root, cleanup } = await createTempWorkspace();
		try {
			await seedWorkspace(root, snapshot);
			const paths = resolvePaths(root);
			await writeMigration(paths, applied.id, applied);
			await writeMigration(paths, pending.id, pending);

			const result = await runPlan(
				{
					environment: "staging",
					root,
					env: { EMDASH_URL: "http://example.test", EMDASH_TOKEN: "tok" },
					kitVersion: "0.0.0",
				},
				{
					createPlugin: () =>
						mockPlugin({
							migrations: [{ id: applied.id, checksum: applied.checksum, status: "applied" }],
						}),
					fetchLive: async () => live,
				},
			);

			expect(result.ok).toBe(true);
			if (!result.ok) return;
			expect(result.report.drift.ok).toBe(false);
			expect(result.report.drift.lines).toContain("field added: posts.body");
			expect(result.report.pending.map((p) => p.id)).toEqual(["20260102000000_b"]);
			expect(result.report.pending[0]?.ops[0]?.kind).toBe("createField");
			expect(result.report.pending[0]?.impacts).toBeUndefined();
			expect(result.report.ledger.checksumOk).toBe(true);
			expect(result.report.ledger.applied).toBe(1);
			expect(result.markdown).toContain("field added: posts.body");
			expect(result.markdown).toContain("20260102000000_b");
			expect(result.markdown).not.toContain("#### Impact");
			expect(result.markdown).not.toContain("tok");
			expect(result.json).toContain('"environment": "staging"');
			expect(result.json).not.toContain("tok");
		} finally {
			await cleanup();
		}
	});

	it("attaches per-locale destructive impact counts", async () => {
		const snapshot = buildSnapshot(
			normalizeSchema(
				defineSchema({
					collections: [
						defineCollection({
							slug: "posts",
							label: "Posts",
							fields: [
								defineField({ slug: "title", label: "Title", type: "string" }),
								defineField({ slug: "legacy", label: "Legacy", type: "string" }),
							],
						}),
					],
				}),
			),
		);

		const postsCollection = snapshot.collections.find((c) => c.slug === "posts");
		expect(postsCollection).toBeDefined();
		if (!postsCollection) return;

		const applied = migration("20260101000000_a", [
			{
				op: "createCollection",
				class: "safe",
				collection: postsCollection,
			},
		]);
		const pendingBody = {
			format: "emdash-schema-kit.migration" as const,
			formatVersion: 1 as const,
			id: "20260102000000_del",
			fromSnapshot: "sha256:from",
			toSnapshot: "sha256:to",
			destructive: true,
			approval: {
				confirmedAt: "2026-01-01T00:00:00.000Z",
				confirmedBy: "tester",
				impact: [
					{
						opIndex: 0,
						op: "deleteField" as const,
						target: { collection: "posts", field: "legacy" },
						maxNonEmptyValues: 0,
					},
				],
			},
			ops: [
				{
					op: "deleteField" as const,
					class: "destructive" as const,
					collectionSlug: "posts",
					fieldSlug: "legacy",
				},
			],
		};
		const pending: MigrationDocument = {
			...pendingBody,
			checksum: checksumMigrationBody(pendingBody),
		};

		const listContent = vi.fn(async (params: { locale?: string }) => {
			if (params.locale === "en") {
				return {
					items: [
						{ id: "1", data: { legacy: "a" } },
						{ id: "2", data: { legacy: "" } },
					],
				};
			}
			return {
				items: [
					{ id: "3", data: { legacy: "x" } },
					{ id: "4", data: { legacy: "y" } },
				],
			};
		});
		const contentClient: ListContentClient = { listContent };

		const { root, cleanup } = await createTempWorkspace();
		try {
			await seedWorkspace(root, snapshot);
			const paths = resolvePaths(root);
			await writeMigration(paths, applied.id, applied);
			await writeMigration(paths, pending.id, pending);

			const result = await runPlan(
				{
					environment: "staging",
					root,
					env: { EMDASH_URL: "http://example.test", EMDASH_TOKEN: "tok" },
					kitVersion: "0.0.0",
				},
				{
					createPlugin: () =>
						mockPlugin({
							migrations: [{ id: applied.id, checksum: applied.checksum, status: "applied" }],
						}),
					fetchLive: async () => snapshot,
					createContentClient: () => contentClient,
					resolveLocales: async () => ({ defaultLocale: "en", locales: ["en", "fr"] }),
				},
			);

			expect(result.ok).toBe(true);
			if (!result.ok) return;
			expect(listContent).toHaveBeenCalled();
			const impact = result.report.pending[0]?.impacts?.[0];
			expect(impact).toEqual({
				op: "deleteField",
				target: "posts.legacy",
				perLocale: { en: 1, fr: 2 },
				total: 3,
				approvedMax: 0,
			});
			expect(result.markdown).toContain("#### Impact (`deleteField` posts.legacy)");
			expect(result.markdown).toContain("| en | 1 |");
			expect(result.markdown).toContain("| fr | 2 |");
			expect(result.markdown).toContain("| **total** | **3** (approved max: 0) |");
		} finally {
			await cleanup();
		}
	});

	it("keeps plan ok when content impact counting fails", async () => {
		const snapshot = buildSnapshot(
			normalizeSchema(
				defineSchema({
					collections: [
						defineCollection({
							slug: "posts",
							label: "Posts",
							fields: [defineField({ slug: "legacy", label: "Legacy", type: "string" })],
						}),
					],
				}),
			),
		);

		const pending = migration("20260102000000_del", [
			{
				op: "deleteField",
				class: "destructive",
				collectionSlug: "posts",
				fieldSlug: "legacy",
			},
		]);

		const { root, cleanup } = await createTempWorkspace();
		try {
			await seedWorkspace(root, snapshot);
			const paths = resolvePaths(root);
			await writeMigration(paths, pending.id, pending);

			const result = await runPlan(
				{
					environment: "staging",
					root,
					env: { EMDASH_URL: "http://example.test", EMDASH_TOKEN: "tok" },
				},
				{
					createPlugin: () => mockPlugin({ migrations: [] }),
					fetchLive: async () => snapshot,
					createContentClient: () => ({
						listContent: async () => {
							throw new Error("listContent failed (HTTP 503)");
						},
					}),
					resolveLocales: async () => ({ defaultLocale: "en", locales: ["en"] }),
				},
			);

			expect(result.ok).toBe(true);
			if (!result.ok) return;
			expect(result.report.pending[0]?.impacts?.[0]?.error).toBe("listContent failed (HTTP 503)");
			expect(result.markdown).toContain("Error: listContent failed (HTTP 503)");
		} finally {
			await cleanup();
		}
	});

	it("fails on missing auth", async () => {
		const result = await runPlan({
			environment: "staging",
			env: {},
		});
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.exitCode).toBe(1);
		expect(result.errors.some((e) => /EMDASH_URL/i.test(e))).toBe(true);
	});
});
