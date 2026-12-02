import type { PluginDescriptor } from "emdash";

/** Default export: the EmDash sandboxed plugin descriptor (`sandboxed: [schemaKit]`). */
export { default } from "@bbtgnn/emdash-schema-kit-plugin";

/**
 * Trusted, in-process descriptor (`plugins: [schemaKitPlugin()]`). Use on hosts that
 * cannot run sandboxed plugins (e.g. Cloudflare Workers Free). Same plugin id,
 * storage, KV keys, and routes as the default export. Never list both.
 */
export declare function schemaKitPlugin(): PluginDescriptor;
