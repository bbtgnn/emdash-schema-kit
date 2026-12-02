import type { PluginDescriptor } from "emdash";

/**
 * Descriptor for registering schema-kit as a trusted, in-process plugin
 * (`emdash({ plugins: [schemaKitPlugin()] })`). Same plugin id, storage,
 * KV keys, and routes as the sandboxed default export.
 */
export declare function schemaKitPlugin(): PluginDescriptor;
export default schemaKitPlugin;
