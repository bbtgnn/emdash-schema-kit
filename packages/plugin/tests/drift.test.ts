import { createPluginTestHost, type PluginTestHost } from "@emdash-cms/plugin-test";
import { afterEach, describe, expect, it } from "vitest";

let host: PluginTestHost | undefined;

afterEach(async () => {
	await host?.dispose();
	host = undefined;
});

describe("drift route", () => {
	it("reports equal when the submitted checksum matches live", async () => {
		host = await createPluginTestHost();
		await host.createCollection({
			slug: "posts",
			label: "Posts",
			fields: [{ slug: "title", label: "Title", type: "string" }],
		});

		const probe = await host.invokeRoute("drift", { checksum: "sha256:deadbeef" });
		expect(probe).toMatchObject({
			ok: true,
			equal: false,
			scope: "collections",
		});
		const liveChecksum = (probe as { liveChecksum: string }).liveChecksum;
		expect(liveChecksum).toMatch(/^sha256:[0-9a-f]{64}$/);

		const match = await host.invokeRoute("drift", { checksum: liveChecksum });
		expect(match).toMatchObject({
			ok: true,
			equal: true,
			liveChecksum,
			submittedChecksum: liveChecksum,
		});
	});

	it("reports equal when a submitted snapshot body matches liveNormalized", async () => {
		host = await createPluginTestHost();
		await host.createCollection({
			slug: "pages",
			label: "Pages",
			fields: [{ slug: "title", label: "Title", type: "string" }],
		});

		const probe = await host.invokeRoute("drift", { checksum: "nope" });
		const liveNormalized = (probe as { liveNormalized: unknown }).liveNormalized;

		const match = await host.invokeRoute("drift", { snapshot: liveNormalized });
		expect(match).toMatchObject({
			ok: true,
			equal: true,
		});
	});
});
