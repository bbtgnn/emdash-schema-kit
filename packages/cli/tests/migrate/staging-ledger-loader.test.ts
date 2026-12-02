import { describe, expect, it, vi } from "vitest";
import { loadStagingLedger } from "../../src/migrate/staging-ledger-loader.js";
import { createMemoryPluginClient } from "../../src/plugin/memory.js";
import type { MigrationRecord, PluginClient } from "../../src/plugin/plugin-client.js";

function row(
	partial: Partial<MigrationRecord> & Pick<MigrationRecord, "id" | "checksum">,
): MigrationRecord {
	return {
		status: "applied",
		appliedAt: "2026-01-01T00:00:00.000Z",
		environment: "staging",
		lastError: null,
		...partial,
	};
}

describe("loadStagingLedger", () => {
	it("returns null when STAGING_* auth is missing", async () => {
		expect(await loadStagingLedger({ env: {} })).toBeNull();
		expect(
			await loadStagingLedger({
				env: { STAGING_EMDASH_URL: "http://staging.example/" },
			}),
		).toBeNull();
	});

	it("returns null when ledger get fails", async () => {
		const createPlugin = vi.fn(
			(): PluginClient => ({
				...createMemoryPluginClient(),
				ledgerGet: async () => ({
					ok: false as const,
					error: { code: "HTTP_ERROR" as const, message: "down" },
				}),
			}),
		);
		const result = await loadStagingLedger({
			env: {
				STAGING_EMDASH_URL: "http://staging.example/",
				STAGING_EMDASH_TOKEN: "tok",
			},
			createPlugin,
		});
		expect(result).toBeNull();
		expect(createPlugin).toHaveBeenCalledWith({
			baseUrl: "http://staging.example",
			token: "tok",
		});
	});

	it("returns staging ledger rows via MemoryPluginClient", async () => {
		const migrations = [row({ id: "m1", checksum: "sha256:abc" })];
		const result = await loadStagingLedger({
			env: {
				STAGING_EMDASH_URL: "http://staging.example/",
				STAGING_EMDASH_TOKEN: "tok",
			},
			createPlugin: () => createMemoryPluginClient({ migrations }),
		});
		expect(result).toEqual(migrations);
	});

	it("passes stagingEnv as the ledger environment label", async () => {
		const ledgerGet = vi.fn(async () => ({
			ok: true as const,
			migrations: [] as MigrationRecord[],
			steps: [],
		}));
		await loadStagingLedger({
			stagingEnv: "preview",
			env: {
				STAGING_EMDASH_URL: "http://staging.example",
				STAGING_EMDASH_TOKEN: "tok",
			},
			createPlugin: () => ({
				...createMemoryPluginClient(),
				ledgerGet,
			}),
		});
		expect(ledgerGet).toHaveBeenCalledWith({ environment: "preview" });
	});
});
