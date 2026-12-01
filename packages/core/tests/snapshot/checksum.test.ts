import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { defineCollection } from "../../src/dsl/define-collection.js";
import { defineField } from "../../src/dsl/define-field.js";
import { defineSchema } from "../../src/dsl/define-schema.js";
import { normalizeSchema } from "../../src/normalize/normalize-schema.js";
import { buildSnapshot } from "../../src/snapshot/build-snapshot.js";
import { checksumOfCanonicalJson } from "../../src/snapshot/checksum.js";
import { serializeCanonical } from "../../src/snapshot/serialize.js";

describe("checksum", () => {
	it("uses sha256: + lowercase hex over body without checksum", () => {
		const snapshot = buildSnapshot(
			normalizeSchema(
				defineSchema({
					collections: [
						defineCollection({
							slug: "posts",
							label: "Posts",
							fields: [defineField({ slug: "title", label: "Title", type: "string" })],
						}),
					],
				}),
			),
		);

		const { checksum, ...body } = snapshot;
		const expectedHex = createHash("sha256").update(serializeCanonical(body), "utf8").digest("hex");
		expect(checksum).toBe(`sha256:${expectedHex}`);
		expect(checksum).toBe(checksumOfCanonicalJson(serializeCanonical(body)));
		expect(checksum.startsWith("sha256:")).toBe(true);
		expect(checksum.slice("sha256:".length)).toMatch(/^[0-9a-f]+$/);
	});
});
