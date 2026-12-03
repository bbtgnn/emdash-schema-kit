import { createHash, webcrypto } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
	comparableSnapshotBody,
	liveSchemaToNormalized,
	schemasEqualCanonical,
	serializeCanonical,
	snapshotBody,
	snapshotsEquivalent,
} from "../../src/iso/index.js";
import { buildSnapshot } from "../../src/snapshot/build-snapshot.js";
import { checksumOfCanonicalJson } from "../../src/snapshot/checksum.js";

async function webCryptoChecksum(json: string): Promise<string> {
	const bytes = new TextEncoder().encode(json);
	const digest = await webcrypto.subtle.digest("SHA-256", bytes);
	const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
	return `sha256:${hex}`;
}

describe("iso normalize + checksum adapters", () => {
	const live = {
		collections: [
			{
				slug: "posts",
				label: "Posts",
				hasSeo: true,
				fields: [
					{
						slug: "title",
						label: "Title",
						type: "string",
						required: true,
						sortOrder: 0,
					},
				],
			},
		],
	};

	it("liveSchemaToNormalized strips hasSeo into supports", () => {
		const normalized = liveSchemaToNormalized(live);
		expect(normalized.collections[0]?.supports).toContain("seo");
		expect(JSON.stringify(normalized)).not.toContain("hasSeo");
	});

	it("Node and WebCrypto checksum adapters agree on canonical body", async () => {
		const normalized = liveSchemaToNormalized(live);
		const json = serializeCanonical(comparableSnapshotBody(normalized));
		const node = checksumOfCanonicalJson(json);
		const web = await webCryptoChecksum(json);
		expect(node).toBe(web);
		expect(node).toBe(`sha256:${createHash("sha256").update(json, "utf8").digest("hex")}`);
	});

	it("schemasEqualCanonical is order-insensitive for collections", () => {
		const a = liveSchemaToNormalized(live);
		const b = {
			...a,
			collections: [...a.collections].reverse(),
		};
		expect(schemasEqualCanonical(a, b)).toBe(true);
	});

	it("schemasEqualCanonical is false when labels differ", () => {
		const a = liveSchemaToNormalized(live);
		const b = {
			...a,
			collections: a.collections.map((c) => (c.slug === "posts" ? { ...c, label: "Articles" } : c)),
		};
		expect(schemasEqualCanonical(a, b)).toBe(false);
	});

	it("snapshotBody strips envelope; snapshotsEquivalent fast-paths checksum then body", () => {
		const normalized = liveSchemaToNormalized(live);
		const a = buildSnapshot(normalized);
		const sameChecksum = { ...a };
		const forgedChecksum = { ...a, checksum: "sha256:deadbeef" };
		const empty = buildSnapshot({
			collections: [],
			blockTypes: [],
			relations: [],
			menus: [],
		});
		expect(snapshotBody(a)).toEqual({
			collections: a.collections,
			blockTypes: a.blockTypes,
			relations: a.relations,
			menus: a.menus,
		});
		expect(snapshotsEquivalent(a, sameChecksum)).toBe(true);
		expect(snapshotsEquivalent(a, forgedChecksum)).toBe(true);
		expect(snapshotsEquivalent(a, empty)).toBe(false);
	});
});
