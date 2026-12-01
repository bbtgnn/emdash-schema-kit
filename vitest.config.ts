import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		// Plugin uses @emdash-cms/plugin-test (Vitest 4 + workerd pool) — run via package filter.
		projects: ["packages/core", "packages/cli"],
	},
});
