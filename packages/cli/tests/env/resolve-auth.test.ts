import { describe, expect, it } from "vitest";
import { isProductionEnvironment } from "../../src/apply/staging-rehearsal.js";
import { resolveAuth, resolveStagingAuth } from "../../src/env/resolve-auth.js";

describe("resolveAuth", () => {
	it("reads EMDASH_URL and EMDASH_TOKEN", () => {
		const auth = resolveAuth({
			environment: "local",
			env: {
				EMDASH_URL: "http://127.0.0.1:4321/",
				EMDASH_TOKEN: "tok_abc",
			},
		});
		expect(auth).toEqual({
			baseUrl: "http://127.0.0.1:4321",
			token: "tok_abc",
			environment: "local",
		});
	});

	it("fails when URL or token is missing", () => {
		expect(() =>
			resolveAuth({
				environment: "staging",
				env: { EMDASH_URL: "http://example.com" },
			}),
		).toThrow(/EMDASH_TOKEN/);
		expect(() =>
			resolveAuth({
				environment: "staging",
				env: { EMDASH_TOKEN: "tok" },
			}),
		).toThrow(/EMDASH_URL/);
	});
});

describe("resolveStagingAuth", () => {
	it("returns null when STAGING_EMDASH_URL or STAGING_EMDASH_TOKEN is missing", () => {
		expect(resolveStagingAuth({ env: {} })).toBeNull();
		expect(
			resolveStagingAuth({
				env: { STAGING_EMDASH_URL: "http://staging.example/" },
			}),
		).toBeNull();
		expect(
			resolveStagingAuth({
				env: { STAGING_EMDASH_TOKEN: "tok_staging" },
			}),
		).toBeNull();
	});

	it("returns auth when both staging URL and token are set", () => {
		expect(
			resolveStagingAuth({
				stagingEnv: "staging",
				env: {
					STAGING_EMDASH_URL: "http://staging.example/",
					STAGING_EMDASH_TOKEN: "tok_staging",
				},
			}),
		).toEqual({
			baseUrl: "http://staging.example",
			token: "tok_staging",
			environment: "staging",
		});
	});

	it("defaults staging environment label to staging", () => {
		expect(
			resolveStagingAuth({
				env: {
					STAGING_EMDASH_URL: "http://staging.example",
					STAGING_EMDASH_TOKEN: "tok",
				},
			})?.environment,
		).toBe("staging");
	});
});

describe("runMigrate staging load gate", () => {
	it("only production env labels load staging ledger (runMigrate condition)", () => {
		// Mirrors runMigrate: `if (isProductionEnvironment(auth.environment)) fetchStagingLedger`
		expect(isProductionEnvironment("production")).toBe(true);
		expect(isProductionEnvironment("staging")).toBe(false);
		expect(isProductionEnvironment("local")).toBe(false);
	});
});
