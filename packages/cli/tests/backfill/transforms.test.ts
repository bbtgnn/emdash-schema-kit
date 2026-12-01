import type { BackfillStep } from "@bbtgnn/emdash-schema-kit-core";
import { describe, expect, it } from "vitest";
import { applyTransform } from "../../src/backfill/transforms.js";
import type { ContentEntry } from "../../src/content/get-content.js";

function entry(partial: Partial<ContentEntry> & Pick<ContentEntry, "id" | "data">): ContentEntry {
	return {
		status: "published",
		_rev: "rev-1",
		...partial,
	};
}

describe("applyTransform", () => {
	it("copies fromField to toField", () => {
		const step: BackfillStep = {
			id: "c1",
			collection: "posts",
			kind: "copy",
			fromField: "old_title",
			toField: "new_title",
		};
		expect(applyTransform(step, entry({ id: "1", data: { old_title: "Hello" } }))).toEqual({
			data: { new_title: "Hello" },
		});
	});

	it("returns null when copy is already applied (noop)", () => {
		const step: BackfillStep = {
			id: "c1",
			collection: "posts",
			kind: "copy",
			fromField: "old_title",
			toField: "new_title",
		};
		expect(
			applyTransform(step, entry({ id: "1", data: { old_title: "Hello", new_title: "Hello" } })),
		).toBeNull();
	});

	it("sets constant value", () => {
		const step: BackfillStep = {
			id: "s1",
			collection: "posts",
			kind: "set",
			toField: "flag",
			value: "filled",
		};
		expect(applyTransform(step, entry({ id: "1", data: {} }))).toEqual({
			data: { flag: "filled" },
		});
	});

	it("maps trim/lowercase/uppercase/string", () => {
		const base = {
			id: "m1",
			collection: "posts",
			kind: "map" as const,
			fromField: "title",
			toField: "title",
		};
		expect(
			applyTransform({ ...base, map: "trim" }, entry({ id: "1", data: { title: "  Hi  " } })),
		).toEqual({ data: { title: "Hi" } });
		expect(
			applyTransform({ ...base, map: "lowercase" }, entry({ id: "1", data: { title: "Hi" } })),
		).toEqual({ data: { title: "hi" } });
		expect(
			applyTransform({ ...base, map: "uppercase" }, entry({ id: "1", data: { title: "Hi" } })),
		).toEqual({ data: { title: "HI" } });
		expect(
			applyTransform(
				{ ...base, map: "string", fromField: "n", toField: "s" },
				entry({ id: "1", data: { n: 42 } }),
			),
		).toEqual({ data: { s: "42" } });
	});

	it("copies reference field ids once as references patch", () => {
		const step: BackfillStep = {
			id: "r1",
			collection: "posts",
			kind: "copy",
			fromField: "author",
			toField: "coauthor",
			reference: true,
		};
		const result = applyTransform(
			step,
			entry({
				id: "1",
				data: {},
				references: {
					author: { children: [{ id: "a1" }, { id: "a2" }] },
					coauthor: { children: [] },
				},
			}),
		);
		expect(result).toEqual({ references: { coauthor: ["a1", "a2"] } });
	});

	it("returns null for reference noop", () => {
		const step: BackfillStep = {
			id: "r1",
			collection: "posts",
			kind: "set",
			toField: "author",
			value: ["a1"],
			reference: true,
		};
		expect(
			applyTransform(
				step,
				entry({
					id: "1",
					data: {},
					references: { author: { children: [{ id: "a1" }] } },
				}),
			),
		).toBeNull();
	});
});
