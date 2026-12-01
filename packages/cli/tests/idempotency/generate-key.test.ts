import { describe, expect, it } from "vitest";
import { generateIdempotencyKey } from "../../src/idempotency/generate-key.js";

describe("generateIdempotencyKey", () => {
	it("is stable for the same content tuple", () => {
		const parts = {
			migrationId: "20260101_copy_title",
			stepIndex: 1_000_000,
			op: "content.update" as const,
			entryId: "01ABC",
			locale: "en",
		};
		expect(generateIdempotencyKey(parts)).toBe(
			"skv1:20260101_copy_title:1000000:content.update:01ABC:en",
		);
		expect(generateIdempotencyKey(parts)).toBe(generateIdempotencyKey(parts));
	});

	it("differs for content.update vs content.publish", () => {
		const base = {
			migrationId: "mig",
			stepIndex: 0,
			entryId: "e1",
			locale: "fr",
		};
		const update = generateIdempotencyKey({ ...base, op: "content.update" });
		const publish = generateIdempotencyKey({ ...base, op: "content.publish" });
		expect(update).not.toBe(publish);
		expect(update).toContain("content.update");
		expect(publish).toContain("content.publish");
	});

	it("is stable for schema tuples with entry/locale placeholders", () => {
		const key = generateIdempotencyKey({
			migrationId: "mig_schema",
			stepIndex: 3,
			op: "schema.createField",
		});
		expect(key).toBe("skv1:mig_schema:3:schema.createField:-:-");
		expect(
			generateIdempotencyKey({
				migrationId: "mig_schema",
				stepIndex: 3,
				op: "schema.createField",
			}),
		).toBe(key);
	});

	it("differs when entryId, locale, or stepIndex change", () => {
		const base = {
			migrationId: "mig",
			stepIndex: 1,
			op: "content.update" as const,
			entryId: "a",
			locale: "en",
		};
		expect(generateIdempotencyKey({ ...base, entryId: "b" })).not.toBe(
			generateIdempotencyKey(base),
		);
		expect(generateIdempotencyKey({ ...base, locale: "de" })).not.toBe(
			generateIdempotencyKey(base),
		);
		expect(generateIdempotencyKey({ ...base, stepIndex: 2 })).not.toBe(
			generateIdempotencyKey(base),
		);
	});
});
