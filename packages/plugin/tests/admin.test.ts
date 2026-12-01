import { createPluginTestHost, type PluginTestHost } from "@emdash-cms/plugin-test";
import { afterEach, describe, expect, it } from "vitest";

let host: PluginTestHost | undefined;

afterEach(async () => {
	await host?.dispose();
	host = undefined;
});

describe("admin widget", () => {
	it("returns ledger and lock status blocks for the status widget", async () => {
		host = await createPluginTestHost();
		const acquired = await host.invokeRoute("lock/acquire", {
			holderId: "widget-test",
			ttlMs: 60_000,
		});
		expect(acquired).toMatchObject({ ok: true, acquired: true, fenceToken: 1 });

		await host.invokeRoute("ledger/record-migration", {
			fenceToken: 1,
			id: "m-widget",
			checksum: "c",
			status: "applied",
			environment: "local",
		});

		const response = await host.invokeRoute("admin", {
			type: "page_load",
			page: "widget:schema-kit-status",
		});

		expect(response).toMatchObject({
			blocks: expect.arrayContaining([
				expect.objectContaining({ type: "header", text: "Schema kit" }),
				expect.objectContaining({ type: "stats" }),
				expect.objectContaining({ type: "section", text: "Lease lock" }),
				expect.objectContaining({ type: "section", text: "Drift" }),
			]),
		});

		const banner = (response as { blocks: Array<{ type: string; title?: string }> }).blocks.find(
			(b) => b.type === "banner",
		);
		expect(banner?.title).toContain("widget-test");
	});
});
