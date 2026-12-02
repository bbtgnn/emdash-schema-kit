import { adaptSandboxEntry } from "emdash/internal/plugins/adapt-sandbox-entry";
import { describe, expect, it } from "vitest";
// Built artifacts: `pnpm test` runs `emdash-plugin build` first.
import sandboxedDescriptor from "../dist/index.mjs";
import manifest from "../dist/manifest.json";
import runtime from "../dist/plugin.mjs";
import { schemaKitPlugin } from "../trusted.mjs";

type RouteName = string;

function manifestRouteNames(): RouteName[] {
	return (manifest.routes as Array<string | { name: string }>).map((r) =>
		typeof r === "string" ? r : r.name,
	);
}

describe("trusted (in-process) descriptor", () => {
	it("is identical to the sandboxed descriptor except it is a fresh object", () => {
		const trusted = schemaKitPlugin();
		expect(trusted).not.toBe(sandboxedDescriptor);
		expect(trusted).toEqual(sandboxedDescriptor);
		expect(trusted.format).toBe("standard");
		expect(trusted.id).toBe("schema-kit");
	});

	it("declares the same storage collections, indexes, capabilities and route names", () => {
		const trusted = schemaKitPlugin();
		expect(trusted.storage).toEqual(sandboxedDescriptor.storage);
		expect(trusted.storage).toEqual({
			migrations: { indexes: ["status", "appliedAt", "environment"] },
			steps: { indexes: ["migrationId", "status", "stepIndex"] },
			backfill_checkpoints: { indexes: ["migrationId", "stepIndex"] },
		});
		expect(trusted.capabilities).toEqual(["schema:read"]);
		expect(trusted.routes).toEqual(sandboxedDescriptor.routes);
		expect(trusted.adminWidgets).toEqual(sandboxedDescriptor.adminWidgets);
	});

	it("adapts in-process (as EmDash does for plugins: []) with the same runtime shape", () => {
		const trusted = schemaKitPlugin();
		const resolved = adaptSandboxEntry(runtime, trusted);

		expect(resolved.id).toBe("schema-kit");
		expect(resolved.capabilities).toEqual(["schema:read"]);
		expect(resolved.storage).toEqual({
			migrations: { indexes: ["status", "appliedAt", "environment"], uniqueIndexes: undefined },
			steps: { indexes: ["migrationId", "status", "stepIndex"], uniqueIndexes: undefined },
			backfill_checkpoints: { indexes: ["migrationId", "stepIndex"], uniqueIndexes: undefined },
		});
		expect(Object.keys(resolved.routes).sort()).toEqual(manifestRouteNames().sort());
		expect(Object.keys(resolved.routes).sort()).toEqual(
			(trusted.routes ?? []).map((r) => (typeof r === "string" ? r : r.name)).sort(),
		);
		// Auth shape: only `health` is public; everything else is private (PAT `admin` scope).
		for (const [name, route] of Object.entries(resolved.routes)) {
			expect(route.public === true, name).toBe(name === "health");
		}
		expect(resolved.admin.widgets).toEqual(trusted.adminWidgets);
	});

	it("serves routes through the in-process adapter (shared handlers, kv lock)", async () => {
		const resolved = adaptSandboxEntry(runtime, schemaKitPlugin());

		const store = new Map<string, { value: unknown; revision: string }>();
		let rev = 0;
		const ctx = {
			plugin: { id: "schema-kit", version: "test" },
			log: { debug() {}, info() {}, warn() {}, error() {} },
			kv: {
				get: async (key: string) => store.get(key)?.value ?? null,
				getVersioned: async (key: string) => store.get(key) ?? null,
				compareAndSet: async (key: string, expected: string | null, value: unknown) => {
					const current = store.get(key);
					if ((current?.revision ?? null) !== expected) return { applied: false };
					const revision = String(++rev);
					store.set(key, { value, revision });
					return { applied: true, revision };
				},
				compareAndDelete: async (key: string, expected: string) => {
					if (store.get(key)?.revision !== expected) return { applied: false };
					store.delete(key);
					return { applied: true };
				},
			},
		};
		// Standard adapter passes a real Request and the plugin context flat on `ctx`.
		const call = (route: string, input: unknown) =>
			resolved.routes[route]?.handler({
				...ctx,
				input,
				request: new Request(`https://example.test/_emdash/api/plugins/schema-kit/${route}`, {
					method: "POST",
				}),
				requestMeta: {},
			} as never);

		expect(await call("health", undefined)).toEqual({ ok: true, pluginId: "schema-kit" });

		const acquired = await call("lock/acquire", { holderId: "a", ttlMs: 60_000 });
		expect(acquired).toMatchObject({ ok: true, acquired: true, fenceToken: 1 });
		const contested = await call("lock/acquire", { holderId: "b", ttlMs: 60_000 });
		expect(contested).toMatchObject({ ok: true, acquired: false });
		expect(await call("lock/status", { holderId: "a" })).toMatchObject({
			ok: true,
			held: true,
			heldByCaller: true,
		});
		expect(await call("lock/acquire", { holderId: "" })).toMatchObject({
			ok: false,
			error: { code: "VALIDATION_ERROR" },
		});
	});
});
