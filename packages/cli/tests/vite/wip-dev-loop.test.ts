import type { SnapshotDocument } from "@bbtgnn/emdash-schema-kit-core";
import { describe, expect, it, vi } from "vitest";
import type { GenerateResult } from "../../src/generate/run-generate.js";
import type { MigrateResult } from "../../src/migrate/run-migrate.js";
import { isWatchedSchemaPath, schemaKitDev, schemaKitVite } from "../../src/vite/schema-kit-dev.js";
import {
	createWipDevLoop,
	SCHEMA_KIT_STATUS_EVENT,
	type SchemaKitStatusEvent,
	type WipDevLogger,
} from "../../src/vite/wip-dev-loop.js";

const emptySnap = { schema: { collections: [] } } as unknown as SnapshotDocument;

function createLogger(): WipDevLogger & { lines: { level: string; msg: string }[] } {
	const lines: { level: string; msg: string }[] = [];
	return {
		lines,
		info: (msg) => lines.push({ level: "info", msg }),
		warn: (msg) => lines.push({ level: "warn", msg }),
		error: (msg) => lines.push({ level: "error", msg }),
	};
}

describe("createWipDevLoop", () => {
	it("all-safe written → generate then migrate", async () => {
		const logger = createLogger();
		const onStatus = vi.fn();
		const generate = vi.fn(
			async (): Promise<GenerateResult> => ({
				ok: true,
				status: "written",
				migrationId: "20260101120000_wip",
			}),
		);
		const migrate = vi.fn(
			async (): Promise<MigrateResult> => ({
				ok: true,
				status: "applied",
				appliedMigrationIds: ["20260101120000_wip"],
				baselinedMigrationIds: [],
				messages: ["ok"],
				exitCode: 0,
			}),
		);

		const loop = createWipDevLoop({
			root: "/kit",
			debounceMs: 0,
			logger,
			onStatus,
			loadTarget: async () => emptySnap,
			generate,
			migrate,
		});

		loop.notify();
		await loop.flush();

		expect(generate).toHaveBeenCalledTimes(1);
		expect(generate).toHaveBeenCalledWith({
			root: "/kit",
			wip: true,
			targetSnapshot: emptySnap,
		});
		expect(migrate).toHaveBeenCalledTimes(1);
		expect(migrate).toHaveBeenCalledWith({ environment: "local", root: "/kit" });
		expect(logger.lines.some((l) => l.level === "info" && /WIP generate written/.test(l.msg))).toBe(
			true,
		);
		expect(onStatus.mock.calls.map((c) => c[0] as SchemaKitStatusEvent)).toEqual([
			{
				type: SCHEMA_KIT_STATUS_EVENT,
				phase: "generate",
				status: "written",
				migrationId: "20260101120000_wip",
			},
			{
				type: SCHEMA_KIT_STATUS_EVENT,
				phase: "migrate",
				status: "applied",
				appliedMigrationIds: ["20260101120000_wip"],
			},
		]);
	});

	it("destructive blocked generate → migrate not invoked", async () => {
		const logger = createLogger();
		const onStatus = vi.fn();
		const generate = vi.fn(
			async (): Promise<GenerateResult> => ({
				ok: false,
				status: "blocked",
				messages: [
					"Destructive changes detected (deleteField/deleteCollection). Re-run with --yes-destructive and --approved-impact.",
				],
				pending: {
					destructive: [{ op: "deleteField", collection: "posts", field: "body" }],
				},
			}),
		);
		const migrate = vi.fn(
			async (): Promise<MigrateResult> => ({
				ok: true,
				status: "noop",
				appliedMigrationIds: [],
				baselinedMigrationIds: [],
				messages: [],
				exitCode: 0,
			}),
		);

		const loop = createWipDevLoop({
			root: "/kit",
			debounceMs: 0,
			logger,
			onStatus,
			loadTarget: async () => emptySnap,
			generate,
			migrate,
		});

		loop.notify();
		await loop.flush();

		expect(generate).toHaveBeenCalledTimes(1);
		expect(migrate).not.toHaveBeenCalled();
		expect(
			logger.lines.some(
				(l) => l.level === "warn" && /Destructive schema change blocked/.test(l.msg),
			),
		).toBe(true);
		expect(onStatus.mock.calls.map((c) => c[0] as SchemaKitStatusEvent)).toEqual([
			{
				type: SCHEMA_KIT_STATUS_EVENT,
				phase: "generate",
				status: "blocked",
				reason: "destructive",
				message:
					"Destructive changes detected (deleteField/deleteCollection). Re-run with --yes-destructive and --approved-impact.",
				pending: {
					destructive: [{ op: "deleteField", collection: "posts", field: "body" }],
				},
			},
		]);
	});

	it("destructive-looking messages without pending.destructive → reason blocked", async () => {
		const logger = createLogger();
		const onStatus = vi.fn();
		const generate = vi.fn(
			async (): Promise<GenerateResult> => ({
				ok: false,
				status: "blocked",
				messages: [
					"Destructive changes detected (deleteField/deleteCollection). Re-run with --yes-destructive and --approved-impact.",
				],
			}),
		);
		const migrate = vi.fn();

		const loop = createWipDevLoop({
			root: "/kit",
			debounceMs: 0,
			logger,
			onStatus,
			loadTarget: async () => emptySnap,
			generate,
			migrate,
		});

		loop.notify();
		await loop.flush();

		expect(migrate).not.toHaveBeenCalled();
		expect(
			logger.lines.some(
				(l) => l.level === "warn" && /Destructive schema change blocked/.test(l.msg),
			),
		).toBe(false);
		expect(
			logger.lines.some(
				(l) => l.level === "warn" && /WIP generate blocked — migrate skipped/.test(l.msg),
			),
		).toBe(true);
		expect(onStatus.mock.calls.map((c) => c[0] as SchemaKitStatusEvent)).toEqual([
			{
				type: SCHEMA_KIT_STATUS_EVENT,
				phase: "generate",
				status: "blocked",
				reason: "blocked",
				message:
					"Destructive changes detected (deleteField/deleteCollection). Re-run with --yes-destructive and --approved-impact.",
			},
		]);
	});

	it("rename blocked generate → status carries pending renames", async () => {
		const logger = createLogger();
		const onStatus = vi.fn();
		const generate = vi.fn(
			async (): Promise<GenerateResult> => ({
				ok: false,
				status: "blocked",
				messages: ["Possible rename detected. Provide --hints to confirm."],
				pending: {
					renames: [
						{
							kind: "field",
							collectionSlug: "posts",
							deletedSlug: "title",
							createdSlug: "headline",
						},
					],
				},
			}),
		);
		const migrate = vi.fn();

		const loop = createWipDevLoop({
			root: "/kit",
			debounceMs: 0,
			logger,
			onStatus,
			loadTarget: async () => emptySnap,
			generate,
			migrate,
		});

		loop.notify();
		await loop.flush();

		expect(migrate).not.toHaveBeenCalled();
		expect(onStatus.mock.calls.map((c) => c[0] as SchemaKitStatusEvent)).toEqual([
			{
				type: SCHEMA_KIT_STATUS_EVENT,
				phase: "generate",
				status: "blocked",
				reason: "blocked",
				message: "Possible rename detected. Provide --hints to confirm.",
				pending: {
					renames: [
						{
							kind: "field",
							collectionSlug: "posts",
							deletedSlug: "title",
							createdSlug: "headline",
						},
					],
				},
			},
		]);
	});

	it("non-destructive blocked generate → status blocked", async () => {
		const logger = createLogger();
		const onStatus = vi.fn();
		const generate = vi.fn(
			async (): Promise<GenerateResult> => ({
				ok: false,
				status: "blocked",
				messages: ["WIP migration already present; finalize or clear before generating."],
			}),
		);
		const migrate = vi.fn();

		const loop = createWipDevLoop({
			root: "/kit",
			debounceMs: 0,
			logger,
			onStatus,
			loadTarget: async () => emptySnap,
			generate,
			migrate,
		});

		loop.notify();
		await loop.flush();

		expect(migrate).not.toHaveBeenCalled();
		expect(onStatus.mock.calls.map((c) => c[0] as SchemaKitStatusEvent)).toEqual([
			{
				type: SCHEMA_KIT_STATUS_EVENT,
				phase: "generate",
				status: "blocked",
				reason: "blocked",
				message: "WIP migration already present; finalize or clear before generating.",
			},
		]);
	});

	it("noop generate → migrate not invoked", async () => {
		const logger = createLogger();
		const onStatus = vi.fn();
		const generate = vi.fn(
			async (): Promise<GenerateResult> => ({
				ok: true,
				status: "noop",
				message: "No changes.",
			}),
		);
		const migrate = vi.fn();

		const loop = createWipDevLoop({
			root: "/kit",
			debounceMs: 0,
			logger,
			onStatus,
			loadTarget: async () => emptySnap,
			generate,
			migrate,
		});

		loop.notify();
		await loop.flush();

		expect(generate).toHaveBeenCalledTimes(1);
		expect(migrate).not.toHaveBeenCalled();
		expect(onStatus.mock.calls.map((c) => c[0] as SchemaKitStatusEvent)).toEqual([
			{
				type: SCHEMA_KIT_STATUS_EVENT,
				phase: "generate",
				status: "noop",
				message: "No changes.",
			},
		]);
	});

	it("written then migrate fail → failed status", async () => {
		const logger = createLogger();
		const onStatus = vi.fn();
		const generate = vi.fn(
			async (): Promise<GenerateResult> => ({
				ok: true,
				status: "written",
				migrationId: "20260101120000_wip",
			}),
		);
		const migrate = vi.fn(
			async (): Promise<MigrateResult> => ({
				ok: false,
				code: "drift",
				message: "live schema drifted",
				messages: ["drift detail"],
				exitCode: 1,
			}),
		);

		const loop = createWipDevLoop({
			root: "/kit",
			debounceMs: 0,
			logger,
			onStatus,
			loadTarget: async () => emptySnap,
			generate,
			migrate,
		});

		loop.notify();
		await loop.flush();

		expect(migrate).toHaveBeenCalledTimes(1);
		expect(onStatus.mock.calls.map((c) => c[0] as SchemaKitStatusEvent)).toEqual([
			{
				type: SCHEMA_KIT_STATUS_EVENT,
				phase: "generate",
				status: "written",
				migrationId: "20260101120000_wip",
			},
			{
				type: SCHEMA_KIT_STATUS_EVENT,
				phase: "migrate",
				status: "failed",
				message: "drift: live schema drifted",
			},
		]);
	});

	it("written with enableMigrate:false → migrate skipped", async () => {
		const logger = createLogger();
		const onStatus = vi.fn();
		const generate = vi.fn(
			async (): Promise<GenerateResult> => ({
				ok: true,
				status: "written",
				migrationId: "20260101120000_wip",
			}),
		);
		const migrate = vi.fn();

		const loop = createWipDevLoop({
			root: "/kit",
			debounceMs: 0,
			enableMigrate: false,
			logger,
			onStatus,
			loadTarget: async () => emptySnap,
			generate,
			migrate,
		});

		loop.notify();
		await loop.flush();

		expect(migrate).not.toHaveBeenCalled();
		expect(onStatus.mock.calls.map((c) => c[0] as SchemaKitStatusEvent)).toEqual([
			{
				type: SCHEMA_KIT_STATUS_EVENT,
				phase: "generate",
				status: "written",
				migrationId: "20260101120000_wip",
			},
			{
				type: SCHEMA_KIT_STATUS_EVENT,
				phase: "migrate",
				status: "skipped",
				reason: "enableMigrate",
				message: "enableMigrate: false",
			},
		]);
	});

	it("rapid events → serialized/debounced (never overlapping generate)", async () => {
		const logger = createLogger();
		let active = 0;
		let maxActive = 0;
		const gates: Array<() => void> = [];

		const generate = vi.fn(async (): Promise<GenerateResult> => {
			active += 1;
			maxActive = Math.max(maxActive, active);
			await new Promise<void>((r) => {
				gates.push(r);
			});
			active -= 1;
			return { ok: true, status: "written", migrationId: "wip" };
		});
		const migrate = vi.fn(
			async (): Promise<MigrateResult> => ({
				ok: true,
				status: "noop",
				appliedMigrationIds: [],
				baselinedMigrationIds: [],
				messages: [],
				exitCode: 0,
			}),
		);

		const loop = createWipDevLoop({
			root: "/kit",
			debounceMs: 0,
			logger,
			loadTarget: async () => emptySnap,
			generate,
			migrate,
		});

		// Three rapid notifies: first starts, rest coalesce while in flight.
		loop.notify();
		loop.notify();
		loop.notify();
		await vi.waitFor(() => {
			expect(generate).toHaveBeenCalledTimes(1);
		});
		expect(maxActive).toBe(1);

		const firstGate = gates[0];
		expect(firstGate).toBeTypeOf("function");
		firstGate?.();
		await vi.waitFor(() => {
			expect(generate).toHaveBeenCalledTimes(2);
		});
		expect(maxActive).toBe(1);

		const secondGate = gates[1];
		expect(secondGate).toBeTypeOf("function");
		secondGate?.();
		await loop.flush();

		expect(generate).toHaveBeenCalledTimes(2);
		expect(migrate).toHaveBeenCalledTimes(2);
		expect(maxActive).toBe(1);
	});

	it("soft-fails load/generate throws without rejecting flush", async () => {
		const logger = createLogger();
		const onStatus = vi.fn();
		const loop = createWipDevLoop({
			root: "/kit",
			debounceMs: 0,
			logger,
			onStatus,
			loadTarget: async () => {
				throw new Error("ssr boom");
			},
			generate: vi.fn(),
			migrate: vi.fn(),
		});

		loop.notify();
		await expect(loop.flush()).resolves.toBeUndefined();
		expect(logger.lines.some((l) => l.level === "error" && /ssr boom/.test(l.msg))).toBe(true);
		expect(onStatus.mock.calls.map((c) => c[0] as SchemaKitStatusEvent)).toEqual([
			{
				type: SCHEMA_KIT_STATUS_EVENT,
				phase: "generate",
				status: "error",
				reason: "threw",
				message: "ssr boom",
			},
		]);
	});
});

describe("schemaKitDev plugin smoke", () => {
	it("exports schemaKitDev / schemaKitVite as serve-only plugin", () => {
		const plugin = schemaKitDev({ root: "/tmp/kit", debounceMs: 10 });
		expect(plugin.name).toBe("emdash-schema-kit-dev");
		expect(plugin.apply).toBe("serve");
		expect(schemaKitVite).toBe(schemaKitDev);
	});

	it("isWatchedSchemaPath ignores migrations and snapshot", () => {
		const schemaDir = "/kit/schema";
		const migrationsDir = "/kit/schema/migrations";
		const snapshotPath = "/kit/schema/snapshot.json";
		expect(
			isWatchedSchemaPath("/kit/schema/index.ts", schemaDir, migrationsDir, snapshotPath),
		).toBe(true);
		expect(
			isWatchedSchemaPath("/kit/schema/helpers.ts", schemaDir, migrationsDir, snapshotPath),
		).toBe(true);
		expect(
			isWatchedSchemaPath(
				"/kit/schema/migrations/20260101_wip/migration.json",
				schemaDir,
				migrationsDir,
				snapshotPath,
			),
		).toBe(false);
		expect(isWatchedSchemaPath(snapshotPath, schemaDir, migrationsDir, snapshotPath)).toBe(false);
	});
});
