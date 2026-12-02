import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildFromDefinitions } from "../../src/build-from-definitions.js";
import { schemasEqualCanonical } from "../../src/iso/snapshot-body.js";
import type { SeedExtras } from "../../src/dsl/types.js";
import { liveSchemaToNormalized } from "../../src/live/live-to-normalized.js";
import { checksumOfCanonicalJson } from "../../src/snapshot/checksum.js";
import { serializeCanonical } from "../../src/snapshot/serialize.js";
import { siteSchemaDefs } from "./fixtures/site-schema.js";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../../../..");
const extrasPath = join(repoRoot, "examples/site/seed/extras.json");

describe("round-trip site-schema fixture (pure)", () => {
	it("emits seed structure ⊕ extras without putting extras on the snapshot", () => {
		const extras = JSON.parse(readFileSync(extrasPath, "utf8")) as SeedExtras;
		const { seed, snapshot, normalized } = buildFromDefinitions(siteSchemaDefs, extras);

		expect(seed.version).toBe("1");
		expect(seed.collections).toHaveLength(2);
		expect(seed.taxonomies).toEqual(extras.taxonomies);
		expect(seed.menus).toEqual(extras.menus);
		expect(seed.widgetAreas).toEqual(extras.widgetAreas);
		expect(seed.meta).toEqual(extras.meta);
		expect(seed.settings).toEqual(extras.settings);
		expect(seed.content).toEqual(extras.content);
		expect(snapshot).not.toHaveProperty("taxonomies");
		expect(snapshot.checksum).toMatch(/^sha256:[0-9a-f]+$/);
		const { checksum, ...body } = snapshot;
		expect(checksum).toBe(checksumOfCanonicalJson(serializeCanonical(body)));
		expect(normalized.collections.map((c) => c.slug).sort()).toEqual(["pages", "posts"]);
	});

	it("matches recorded REST fixture via liveSchemaToNormalized", () => {
		const { normalized } = buildFromDefinitions(siteSchemaDefs);
		const live = JSON.parse(
			readFileSync(
				join(
					dirname(fileURLToPath(import.meta.url)),
					"../live/fixtures/rest-shaped-posts-pages.json",
				),
				"utf8",
			),
		);
		expect(schemasEqualCanonical(normalized, liveSchemaToNormalized(live))).toBe(true);
	});
});
