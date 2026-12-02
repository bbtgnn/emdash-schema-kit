// Hand-written (not generated). `emdash-plugin build` owns `dist/`; this file
// lives beside it so a rebuild never clobbers it.
//
// Descriptor for registering schema-kit as a TRUSTED, in-process plugin:
//
//   emdash({ plugins: [schemaKitPlugin()] })
//
// It is the same standard-format descriptor `emdash-plugin build` generates
// (identical id, capabilities, storage collections + indexes, route names,
// admin widgets), pointing at the same `dist/plugin.mjs` handler module.
// EmDash wraps that module with `adaptSandboxEntry` when the descriptor is
// listed in `plugins: []`, so no route or ledger logic is forked and the data
// (plugin storage rows + `plugin:schema-kit:*` KV keys) is shared with the
// sandboxed registration.
import descriptor from "./dist/index.mjs";

/**
 * @returns {import("emdash").PluginDescriptor} a fresh descriptor suitable for
 * `emdash({ plugins: [...] })`. Never also list it in `sandboxed: []`.
 */
export function schemaKitPlugin() {
	return { ...descriptor, format: "standard" };
}

export default schemaKitPlugin;
