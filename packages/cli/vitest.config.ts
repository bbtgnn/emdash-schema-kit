import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		include: ["tests/**/*.test.ts"],
		// Unit files can parallelize. Live e2e shares one EmDash site (lock + schema):
		// CI/scripts must run `vitest run tests/e2e --no-file-parallelism`.
		fileParallelism: true,
		sequence: {
			concurrent: false,
		},
	},
});
