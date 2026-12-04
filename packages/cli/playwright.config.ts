import { defineConfig, devices } from "@playwright/test";

/**
 * Vite overlay browser e2e (not EmDash live e2e).
 * Browsers: `pnpm exec playwright install chromium` from packages/cli.
 */
export default defineConfig({
	testDir: "./tests/vite-e2e",
	fullyParallel: false,
	forbidOnly: Boolean(process.env.CI),
	retries: process.env.CI ? 1 : 0,
	workers: 1,
	reporter: process.env.CI ? "github" : "list",
	timeout: 60_000,
	use: {
		...devices["Desktop Chrome"],
		trace: "on-first-retry",
	},
	projects: [{ name: "chromium", use: { browserName: "chromium" } }],
});
