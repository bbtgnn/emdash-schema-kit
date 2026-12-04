import { readFile } from "node:fs/promises";
import type { SnapshotDocument } from "@bbtgnn/emdash-schema-kit-core";
import type { ViteDevServer } from "vite";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GenerateResult } from "../../src/generate/run-generate.js";
import { runGenerate } from "../../src/generate/run-generate.js";
import type { MigrateResult } from "../../src/migrate/run-migrate.js";
import {
	overlayApprovedImpactPath,
	overlayHintsPath,
	resolveOverlayGenerateInputs,
	SCHEMA_KIT_ANSWER_EVENT,
	type SchemaKitAnswerPayload,
	writeOverlayAnswers,
} from "../../src/vite/overlay-answers.js";
import { schemaKitDev } from "../../src/vite/schema-kit-dev.js";
import {
	createWipDevLoop,
	SCHEMA_KIT_STATUS_EVENT,
	type SchemaKitStatusEvent,
	type WipDevGenerate,
	type WipDevLogger,
	type WipDevLoop,
	type WipDevLoopOptions,
} from "../../src/vite/wip-dev-loop.js";
import { createTempWorkspace } from "../helpers/workspace.js";

vi.mock("../../src/vite/wip-dev-loop.js", async (importOriginal) => {
	const actual = await importOriginal<typeof import("../../src/vite/wip-dev-loop.js")>();
	return {
		...actual,
		createWipDevLoop: vi.fn(),
	};
});

vi.mock("../../src/generate/run-generate.js", () => ({
	runGenerate: vi.fn(async () => ({
		ok: true,
		status: "written",
		migrationId: "20260101120000_wip",
	})),
}));

const emptySnap = { schema: { collections: [] } } as unknown as SnapshotDocument;

function silentLogger(): WipDevLogger {
	return { info: () => {}, warn: () => {}, error: () => {} };
}

function fakeDevServer(handlers: {
	send?: ReturnType<typeof vi.fn>;
	on?: ReturnType<typeof vi.fn>;
	root?: string;
}): ViteDevServer {
	const on = handlers.on ?? vi.fn();
	return {
		config: {
			root: handlers.root ?? "/tmp/kit",
			logger: { info: () => {}, warn: () => {}, error: () => {} },
		},
		watcher: { add: vi.fn(), on: vi.fn() },
		ws: { send: handlers.send ?? vi.fn(), on },
		httpServer: { once: vi.fn() },
	} as unknown as ViteDevServer;
}

describe("schemaKitDev schema-kit:answer protocol", () => {
	beforeEach(() => {
		vi.mocked(createWipDevLoop).mockReset();
		vi.mocked(runGenerate).mockClear();
	});

	it("persists answer payload then notify() re-kicks the WIP loop", async () => {
		const { root, cleanup } = await createTempWorkspace();
		try {
			const notify = vi.fn();
			const wsHandlers = new Map<string, (data: unknown) => void | Promise<void>>();
			const on = vi.fn((event: string, cb: (data: unknown) => void | Promise<void>) => {
				wsHandlers.set(event, cb);
			});

			vi.mocked(createWipDevLoop).mockImplementation(
				() =>
					({
						notify,
						flush: vi.fn(async () => {}),
						dispose: vi.fn(),
					}) satisfies WipDevLoop,
			);

			const plugin = schemaKitDev({ root, debounceMs: 0 });
			const configure = plugin.configureServer as (server: ViteDevServer) => void;
			configure(fakeDevServer({ on, root }));

			expect(on).toHaveBeenCalledWith(SCHEMA_KIT_ANSWER_EVENT, expect.any(Function));

			const payload: SchemaKitAnswerPayload = {
				hints: { fields: { "posts.title": "headline" } },
				approvedImpact: [
					{ op: "deleteField", collection: "posts", field: "old", maxNonEmptyValues: 0 },
				],
			};
			await wsHandlers.get(SCHEMA_KIT_ANSWER_EVENT)?.(payload);

			expect(JSON.parse(await readFile(overlayHintsPath(root), "utf8"))).toEqual(payload.hints);
			expect(JSON.parse(await readFile(overlayApprovedImpactPath(root), "utf8"))).toEqual(
				payload.approvedImpact,
			);
			expect(notify).toHaveBeenCalledTimes(1);
		} finally {
			await cleanup();
		}
	});

	it("generate adapter passes overlay path strings and yesDestructive to runGenerate", async () => {
		const { root, cleanup } = await createTempWorkspace();
		try {
			let generate: WipDevGenerate | undefined;
			const wsHandlers = new Map<string, (data: unknown) => void | Promise<void>>();
			const on = vi.fn((event: string, cb: (data: unknown) => void | Promise<void>) => {
				wsHandlers.set(event, cb);
			});

			vi.mocked(createWipDevLoop).mockImplementation((options: WipDevLoopOptions) => {
				generate = options.generate;
				return {
					notify: vi.fn(),
					flush: vi.fn(async () => {}),
					dispose: vi.fn(),
				} satisfies WipDevLoop;
			});

			const plugin = schemaKitDev({ root, debounceMs: 0 });
			const configure = plugin.configureServer as (server: ViteDevServer) => void;
			configure(fakeDevServer({ on, root }));

			await wsHandlers.get(SCHEMA_KIT_ANSWER_EVENT)?.({
				hints: { collections: { posts: "articles" } },
				approvedImpact: [{ collection: "drafts", maxNonEmptyValues: 2 }],
			} satisfies SchemaKitAnswerPayload);

			expect(generate).toBeTypeOf("function");
			if (typeof generate !== "function") {
				throw new Error("expected generate callback");
			}
			await generate({ root, wip: true, targetSnapshot: emptySnap });

			expect(runGenerate).toHaveBeenCalledWith({
				root,
				wip: true,
				targetSnapshot: emptySnap,
				hints: overlayHintsPath(root),
				approvedImpact: overlayApprovedImpactPath(root),
				yesDestructive: true,
			});
		} finally {
			await cleanup();
		}
	});
});

describe("overlay answers → all-safe WIP path", () => {
	it("written generate after durable answers still runs migrate", async () => {
		const { root, cleanup } = await createTempWorkspace();
		try {
			await writeOverlayAnswers(root, {
				hints: { fields: { "posts.title": "headline" } },
				approvedImpact: [{ collection: "posts", field: "body", maxNonEmptyValues: 0 }],
			});

			const onStatus = vi.fn();
			const generate = vi.fn(async (input): Promise<GenerateResult> => {
				const overlay = await resolveOverlayGenerateInputs(input.root);
				expect(overlay).toEqual({
					hints: overlayHintsPath(root),
					approvedImpact: overlayApprovedImpactPath(root),
					yesDestructive: true,
				});
				return { ok: true, status: "written", migrationId: "20260101120000_wip" };
			});
			const migrate = vi.fn(
				async (): Promise<MigrateResult> => ({
					ok: true,
					status: "applied",
					appliedMigrationIds: ["20260101120000_wip"],
					baselinedMigrationIds: [],
					messages: [],
					exitCode: 0,
				}),
			);

			// Real loop (unmocked) — importActual bypasses the createWipDevLoop mock.
			const { createWipDevLoop: realCreateWipDevLoop } = await vi.importActual<
				typeof import("../../src/vite/wip-dev-loop.js")
			>("../../src/vite/wip-dev-loop.js");

			const loop = realCreateWipDevLoop({
				root,
				debounceMs: 0,
				logger: silentLogger(),
				onStatus,
				loadTarget: async () => emptySnap,
				generate,
				migrate,
			});

			loop.notify();
			await loop.flush();

			expect(generate).toHaveBeenCalledTimes(1);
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
					status: "applied",
					appliedMigrationIds: ["20260101120000_wip"],
				},
			]);
		} finally {
			await cleanup();
		}
	});
});
