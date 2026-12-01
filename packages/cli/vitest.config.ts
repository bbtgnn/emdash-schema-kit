import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		include: ["tests/**/*.test.ts"],
		// Live e2e shares one EmDash site (lock + schema); keep those serial.
		fileParallelism: true,
		sequence: {
			concurrent: false,
		},
	},
});
