import type { SchemaKitDevOptions } from "./schema-kit-dev.js";
import { schemaKitDev } from "./schema-kit-dev.js";

const STATUS_CHIP_CLIENT_VIRTUAL = "virtual:emdash-schema-kit/status-chip";

type AstroInjectScript = (stage: "page" | "head-inline" | "before-hydration" | "page-ssr", content: string) => void;

type AstroConfigSetup = {
	injectScript: AstroInjectScript;
	updateConfig: (config: { vite?: { plugins?: unknown[] } }) => void;
};

/**
 * Astro integration: registers {@link schemaKitDev} and injects the status-chip
 * client on every page (`injectScript("page")`). Plain `transformIndexHtml` does
 * not run for Astro SSR HTML.
 */
export function schemaKitAstro(options: SchemaKitDevOptions = {}): {
	name: string;
	hooks: {
		"astro:config:setup": (ctx: AstroConfigSetup) => void;
	};
} {
	return {
		name: "emdash-schema-kit-dev",
		hooks: {
			"astro:config:setup"({ injectScript, updateConfig }) {
				injectScript("page", `import "${STATUS_CHIP_CLIENT_VIRTUAL}";`);
				updateConfig({
					vite: {
						plugins: [schemaKitDev(options)],
					},
				});
			},
		},
	};
}
