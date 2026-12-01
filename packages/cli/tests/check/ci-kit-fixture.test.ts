import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { runCheckLocal } from "../../src/check/run-check-local.js";

/** Committed kit root used by GitHub Actions `check --local` (M5). */
const CI_KIT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "../fixtures/ci-kit");

describe("ci-kit fixture", () => {
	it("passes check --local (CI green chain)", async () => {
		const check = await runCheckLocal({ root: CI_KIT_ROOT });
		expect(check).toEqual({ ok: true });
	});
});
