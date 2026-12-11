import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer, type ViteDevServer } from "vite";
import {
	SCHEMA_KIT_STATUS_EVENT,
	type SchemaKitStatusEvent,
} from "../../dist/vite/overlay-protocol.js";
import { schemaKitDev } from "../../dist/vite/schema-kit-dev.js";

const corePackageRoot = fileURLToPath(new URL("../../../core", import.meta.url));
const coreEntry = join(corePackageRoot, "dist/index.js");
const ciKitSchemaDir = fileURLToPath(new URL("../fixtures/ci-kit/schema", import.meta.url));

const INDEX_HTML = `<!doctype html>
<html lang="en">
	<head>
		<meta charset="utf-8" />
		<title>schema-kit vite overlay e2e</title>
	</head>
	<body>
		<main><p>overlay fixture</p></main>
	</body>
</html>
`;

export type OverlayFixture = {
	root: string;
	url: string;
	server: ViteDevServer;
	pushStatus: (event: SchemaKitStatusEvent) => void;
	cleanup: () => Promise<void>;
};

/** Minimal Vite `createServer` + `schemaKitDev` (no EmDash). Requires `pnpm build` first. */
export async function startOverlayFixture(): Promise<OverlayFixture> {
	const root = await mkdtemp(join(tmpdir(), "schema-kit-vite-e2e-"));
	await mkdir(join(root, "schema", "migrations"), { recursive: true });
	await writeFile(join(root, "index.html"), INDEX_HTML, "utf8");
	await writeFile(
		join(root, "schema", "index.ts"),
		await readFile(join(ciKitSchemaDir, "index.ts"), "utf8"),
		"utf8",
	);
	await copyFile(join(ciKitSchemaDir, "snapshot.json"), join(root, "schema", "snapshot.json"));

	const cliSrcVite = fileURLToPath(new URL("../../dist/vite", import.meta.url));

	const server = await createServer({
		root,
		configFile: false,
		plugins: [schemaKitDev({ root, enableMigrate: false, debounceMs: 0 })],
		resolve: {
			alias: {
				"@bbtgnn/emdash-schema-kit-core": coreEntry,
			},
		},
		server: {
			host: "127.0.0.1",
			port: 0,
			strictPort: false,
			fs: {
				allow: [root, corePackageRoot, cliSrcVite],
			},
		},
		logLevel: "error",
		clearScreen: false,
	});

	await server.listen();
	const address = server.httpServer?.address();
	if (!address || typeof address === "string") {
		await server.close();
		await rm(root, { recursive: true, force: true });
		throw new Error("vite e2e fixture: missing listen address");
	}

	const url = `http://127.0.0.1:${address.port}/`;
	return {
		root,
		url,
		server,
		pushStatus: (event) => pushStatusEvent(server, event),
		cleanup: async () => {
			await server.close();
			await rm(root, { recursive: true, force: true });
		},
	};
}

/** Mirrors `sendStatusEvent` in schema-kit-dev (Vite 8 hot + ws paths). */
export function pushStatusEvent(server: ViteDevServer, event: SchemaKitStatusEvent): void {
	const extended = server as ViteDevServer & {
		hot?: { send?: (event: string, data: unknown) => void };
		environments?: { client?: { hot?: { send?: (event: string, data: unknown) => void } } };
	};
	extended.hot?.send?.(SCHEMA_KIT_STATUS_EVENT, event);
	extended.environments?.client?.hot?.send?.(SCHEMA_KIT_STATUS_EVENT, event);
	server.ws.send(SCHEMA_KIT_STATUS_EVENT, event);
}

export async function waitForViteClients(server: ViteDevServer, timeoutMs = 15_000): Promise<void> {
	const started = Date.now();
	while (Date.now() - started < timeoutMs) {
		const clients = (server.ws as { clients?: Set<unknown> }).clients;
		if (clients && clients.size > 0) return;
		await new Promise((r) => setTimeout(r, 50));
	}
	throw new Error("vite e2e fixture: timed out waiting for HMR client");
}
