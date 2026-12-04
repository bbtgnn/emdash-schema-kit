import node from "@astrojs/node";
import react from "@astrojs/react";
import schemaKit from "@bbtgnn/emdash-schema-kit-plugin";
import { schemaKitAstro } from "@bbtgnn/emdash-schema-kit/vite";
import { defineConfig } from "astro/config";
import emdash, { local } from "emdash/astro";
import { sqlite } from "emdash/db";

export default defineConfig({
	output: "server",
	adapter: node({
		mode: "standalone",
	}),
	// Multi-locale signal for P-06 spike (default routing keeps /_emdash/admin unprefixed).
	i18n: {
		defaultLocale: "en",
		locales: ["en", "fr"],
		fallback: { fr: "en" },
	},
	image: {
		layout: "constrained",
		responsiveStyles: true,
	},
	integrations: [
		react(),
		emdash({
			database: sqlite({ url: "file:./data.db" }),
			storage: local({
				directory: "./uploads",
				baseUrl: "/_emdash/api/media/file",
			}),
			sandboxRunner: "@emdash-cms/sandbox-workerd/sandbox",
			sandboxed: [schemaKit],
		}),
		// WIP overlay + generate/migrate loop (injects chip; Astro SSR skips transformIndexHtml).
		schemaKitAstro(),
	],
	devToolbar: { enabled: false },
});
