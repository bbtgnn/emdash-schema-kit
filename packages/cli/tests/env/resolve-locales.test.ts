import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseAstroI18nConfig, resolveLocales } from "../../src/env/resolve-locales.js";
import { createTempWorkspace } from "../helpers/workspace.js";

describe("parseAstroI18nConfig", () => {
	it("parses defaultLocale and locales from astro config source", () => {
		const source = `
export default defineConfig({
  i18n: {
    defaultLocale: "en",
    locales: ["en", "fr"],
    fallback: { fr: "en" },
  },
});
`;
		expect(parseAstroI18nConfig(source)).toEqual({
			defaultLocale: "en",
			locales: ["en", "fr"],
		});
	});
});

describe("resolveLocales", () => {
	it("prefers .emdash/migrations.json i18n when present", async () => {
		const { root, cleanup } = await createTempWorkspace();
		try {
			await mkdir(join(root, ".emdash"), { recursive: true });
			await writeFile(
				join(root, ".emdash", "migrations.json"),
				JSON.stringify({
					i18n: {
						defaultLocale: "en",
						locales: ["en", "fr"],
						fallback: { fr: "en" },
					},
				}),
				"utf8",
			);
			await writeFile(
				join(root, "astro.config.mjs"),
				`export default { i18n: { defaultLocale: "de", locales: ["de"] } };\n`,
				"utf8",
			);
			await expect(resolveLocales(root)).resolves.toEqual({
				defaultLocale: "en",
				locales: ["en", "fr"],
			});
		} finally {
			await cleanup();
		}
	});

	it("falls back to astro.config when manifest is missing", async () => {
		const { root, cleanup } = await createTempWorkspace();
		try {
			await writeFile(
				join(root, "astro.config.mjs"),
				`
import { defineConfig } from "astro/config";
export default defineConfig({
  i18n: {
    defaultLocale: "en",
    locales: ["en", "fr"],
  },
});
`,
				"utf8",
			);
			await expect(resolveLocales(root)).resolves.toEqual({
				defaultLocale: "en",
				locales: ["en", "fr"],
			});
		} finally {
			await cleanup();
		}
	});

	it("reads parent site root when kit root has no i18n", async () => {
		const { root, cleanup } = await createTempWorkspace();
		try {
			await writeFile(
				join(root, "astro.config.ts"),
				`export default { i18n: { defaultLocale: "en", locales: ["en", "it"] } };\n`,
				"utf8",
			);
			const kitRoot = join(root, "schema-kit");
			await mkdir(kitRoot, { recursive: true });
			await expect(resolveLocales(kitRoot)).resolves.toEqual({
				defaultLocale: "en",
				locales: ["en", "it"],
			});
		} finally {
			await cleanup();
		}
	});

	it("defaults to en when no i18n sources exist", async () => {
		const { root, cleanup } = await createTempWorkspace();
		try {
			await expect(resolveLocales(root)).resolves.toEqual({
				defaultLocale: "en",
				locales: ["en"],
			});
		} finally {
			await cleanup();
		}
	});
});
