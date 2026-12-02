import { schemaKitPlugin as pluginDescriptor } from "@bbtgnn/emdash-schema-kit-plugin/trusted";

/** Default export: the EmDash sandboxed plugin descriptor (`sandboxed: [schemaKit]`). */
export { default } from "@bbtgnn/emdash-schema-kit-plugin";

/**
 * Trusted, in-process descriptor (`plugins: [schemaKitPlugin()]`) for hosts that
 * cannot run sandboxed plugins (e.g. Cloudflare Workers Free: no `worker_loaders`).
 * Same plugin id, storage, KV keys and routes as the default export.
 *
 * The entrypoint points at this package's own `plugin-runtime` subpath so the
 * bundler resolves it from the consumer's direct dependency (strict pnpm layouts
 * do not expose the nested `-plugin` package to the project root).
 */
export function schemaKitPlugin() {
	return {
		...pluginDescriptor(),
		entrypoint: "@bbtgnn/emdash-schema-kit/plugin-runtime",
	};
}
