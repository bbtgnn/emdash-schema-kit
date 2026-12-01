import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pathExists } from "../fs/read-write.js";

export type ResolvedLocales = {
	defaultLocale: string;
	locales: string[];
};

const DEFAULT_LOCALES: ResolvedLocales = {
	defaultLocale: "en",
	locales: ["en"],
};

type EmDashMigrationsManifest = {
	i18n?: {
		defaultLocale?: string;
		locales?: string[];
	};
};

function normalizeLocales(defaultLocale: string, locales: string[]): ResolvedLocales {
	const unique = [...new Set(locales.map((l) => l.trim()).filter(Boolean))];
	const def = defaultLocale.trim() || unique[0] || DEFAULT_LOCALES.defaultLocale;
	if (!unique.includes(def)) {
		unique.unshift(def);
	}
	return {
		defaultLocale: def,
		locales: unique.length > 0 ? unique : [...DEFAULT_LOCALES.locales],
	};
}

async function readManifestI18n(dir: string): Promise<ResolvedLocales | null> {
	const manifestPath = join(dir, ".emdash", "migrations.json");
	if (!(await pathExists(manifestPath))) {
		return null;
	}
	try {
		const raw = await readFile(manifestPath, "utf8");
		const parsed = JSON.parse(raw) as EmDashMigrationsManifest;
		const i18n = parsed.i18n;
		if (!i18n || !Array.isArray(i18n.locales) || i18n.locales.length === 0) {
			return null;
		}
		return normalizeLocales(i18n.defaultLocale ?? i18n.locales[0] ?? "en", i18n.locales);
	} catch {
		return null;
	}
}

/**
 * Best-effort parse of Astro `i18n.defaultLocale` / `i18n.locales` without evaluating the config.
 */
export function parseAstroI18nConfig(source: string): ResolvedLocales | null {
	const start = source.search(/\bi18n\s*:\s*\{/);
	if (start < 0) {
		return null;
	}
	const openBrace = source.indexOf("{", start);
	if (openBrace < 0) {
		return null;
	}
	let depth = 0;
	let end = -1;
	for (let i = openBrace; i < source.length; i += 1) {
		const ch = source[i];
		if (ch === "{") depth += 1;
		else if (ch === "}") {
			depth -= 1;
			if (depth === 0) {
				end = i;
				break;
			}
		}
	}
	if (end < 0) {
		return null;
	}
	const block = source.slice(openBrace + 1, end);
	const defaultMatch = block.match(/\bdefaultLocale\s*:\s*["']([^"']+)["']/);
	const localesMatch = block.match(/\blocales\s*:\s*\[([^\]]*)\]/);
	if (!localesMatch?.[1]) {
		return null;
	}
	const locales = [...localesMatch[1].matchAll(/["']([^"']+)["']/g)].map((m) => m[1] ?? "");
	if (locales.length === 0) {
		return null;
	}
	return normalizeLocales(defaultMatch?.[1] ?? locales[0] ?? "en", locales);
}

async function readAstroI18n(dir: string): Promise<ResolvedLocales | null> {
	for (const name of ["astro.config.mjs", "astro.config.ts", "astro.config.js"]) {
		const configPath = join(dir, name);
		if (!(await pathExists(configPath))) {
			continue;
		}
		try {
			const source = await readFile(configPath, "utf8");
			const parsed = parseAstroI18nConfig(source);
			if (parsed) return parsed;
		} catch {
			// try next candidate
		}
	}
	return null;
}

async function resolveFromDir(dir: string): Promise<ResolvedLocales | null> {
	return (await readManifestI18n(dir)) ?? (await readAstroI18n(dir));
}

/**
 * P-06: resolve locales from EmDash build manifest, else Astro config.
 * Looks at kit `--root` and its parent (site root when kit is nested). Never kit-owned.
 */
export async function resolveLocales(root: string): Promise<ResolvedLocales> {
	const fromRoot = await resolveFromDir(root);
	if (fromRoot) return fromRoot;

	const parent = dirname(root);
	if (parent && parent !== root) {
		const fromParent = await resolveFromDir(parent);
		if (fromParent) return fromParent;
	}

	return { ...DEFAULT_LOCALES, locales: [...DEFAULT_LOCALES.locales] };
}
