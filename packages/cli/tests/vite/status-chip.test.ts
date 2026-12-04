import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import type { ViteDevServer } from "vite";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { injectStatusChipScript, schemaKitDev } from "../../src/vite/schema-kit-dev.js";
import {
	createWipDevLoop,
	SCHEMA_KIT_STATUS_EVENT,
	type SchemaKitStatusEvent,
	type WipDevLoop,
	type WipDevLoopOptions,
} from "../../src/vite/wip-dev-loop.js";

const STATUS_CHIP_CLIENT_VIRTUAL = "virtual:emdash-schema-kit/status-chip";

vi.mock("../../src/vite/wip-dev-loop.js", async (importOriginal) => {
	const actual = await importOriginal<typeof import("../../src/vite/wip-dev-loop.js")>();
	return {
		...actual,
		createWipDevLoop: vi.fn(),
	};
});

describe("schemaKitDev status chip injection", () => {
	it("injectStatusChipScript inserts before </body> when missing", () => {
		const html = "<html><body><main></main></body></html>";
		const out = injectStatusChipScript(html);
		expect(out).toContain(`/@id/${STATUS_CHIP_CLIENT_VIRTUAL}`);
		expect(out.indexOf(STATUS_CHIP_CLIENT_VIRTUAL)).toBeLessThan(out.indexOf("</body>"));
		expect(injectStatusChipScript(out)).toBe(out);
	});

	it("injects the virtual status-chip client on transformIndexHtml (serve-only plugin)", () => {
		const plugin = schemaKitDev({ root: "/tmp/kit" });
		expect(plugin.apply).toBe("serve");
		expect(plugin.transformIndexHtml).toBeTypeOf("function");
		const tags =
			typeof plugin.transformIndexHtml === "function"
				? plugin.transformIndexHtml("", {
						path: "/index.html",
						filename: "index.html",
						server: undefined as never,
						bundle: undefined as never,
						chunk: undefined as never,
					})
				: undefined;
		expect(tags).toEqual([
			{
				tag: "script",
				attrs: {
					type: "module",
					src: `/@id/${STATUS_CHIP_CLIENT_VIRTUAL}`,
				},
				injectTo: "body",
			},
		]);
	});

	it("resolves the virtual status-chip id to a null-prefixed virtual module", () => {
		const plugin = schemaKitDev({ root: "/tmp/kit" });
		expect(plugin.resolveId).toBeTypeOf("function");
		const resolved =
			typeof plugin.resolveId === "function"
				? plugin.resolveId(STATUS_CHIP_CLIENT_VIRTUAL, undefined, {
						attributes: {},
						isEntry: false,
					} as never)
				: undefined;
		expect(resolved).toBe(`\0${STATUS_CHIP_CLIENT_VIRTUAL}`);
	});

	it("emits contiguous import.meta.hot so Vite injects createHotContext", () => {
		const sourcePath = fileURLToPath(
			new URL("../../src/vite/status-chip-client.ts", import.meta.url),
		);
		const source = readFileSync(sourcePath, "utf8");
		const { outputText } = ts.transpileModule(source, {
			compilerOptions: {
				module: ts.ModuleKind.ESNext,
				target: ts.ScriptTarget.ESNext,
				verbatimModuleSyntax: true,
			},
			fileName: sourcePath,
		});
		// Vite importAnalysis sets hasHMR only when `import.meta` is immediately followed by `.hot`.
		expect(outputText).toMatch(/import\.meta\.hot\b/);
		expect(outputText).not.toMatch(/=\s*import\.meta\s*;/);
	});
});

function fakeDevServer(send: ReturnType<typeof vi.fn>): ViteDevServer {
	return {
		config: {
			root: "/tmp/kit",
			logger: { info: () => {}, warn: () => {}, error: () => {} },
		},
		watcher: { add: vi.fn(), on: vi.fn() },
		ws: { send, on: vi.fn() },
		httpServer: { once: vi.fn() },
	} as unknown as ViteDevServer;
}

describe("schemaKitDev configureServer → ws.send wiring", () => {
	beforeEach(() => {
		vi.mocked(createWipDevLoop).mockReset();
	});

	it("forwards onStatus events through server.ws.send(SCHEMA_KIT_STATUS_EVENT, event)", () => {
		const send = vi.fn();
		let onStatus: WipDevLoopOptions["onStatus"];
		vi.mocked(createWipDevLoop).mockImplementation((options) => {
			onStatus = options.onStatus;
			return {
				notify: vi.fn(),
				flush: vi.fn(async () => {}),
				dispose: vi.fn(),
			} satisfies WipDevLoop;
		});

		const plugin = schemaKitDev({ root: "/tmp/kit" });
		expect(plugin.configureServer).toBeTypeOf("function");
		const configure = plugin.configureServer as (server: ViteDevServer) => void;
		configure(fakeDevServer(send));

		const event: SchemaKitStatusEvent = {
			type: SCHEMA_KIT_STATUS_EVENT,
			phase: "generate",
			status: "written",
			migrationId: "20260101120000_wip",
		};
		onStatus?.(event);

		expect(send).toHaveBeenCalledTimes(1);
		expect(send).toHaveBeenCalledWith(SCHEMA_KIT_STATUS_EVENT, event);
	});

	it("passes the event object through without a payload transform", () => {
		const send = vi.fn();
		let onStatus: WipDevLoopOptions["onStatus"];
		vi.mocked(createWipDevLoop).mockImplementation((options) => {
			onStatus = options.onStatus;
			return {
				notify: vi.fn(),
				flush: vi.fn(async () => {}),
				dispose: vi.fn(),
			} satisfies WipDevLoop;
		});

		const plugin = schemaKitDev({ root: "/tmp/kit", enableMigrate: false });
		const configure = plugin.configureServer as (server: ViteDevServer) => void;
		configure(fakeDevServer(send));

		const event: SchemaKitStatusEvent = {
			type: SCHEMA_KIT_STATUS_EVENT,
			phase: "migrate",
			status: "skipped",
			reason: "enableMigrate",
			message: "enableMigrate: false",
		};
		onStatus?.(event);

		expect(send.mock.calls[0]?.[1]).toBe(event);
	});
});
