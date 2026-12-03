import {
	buildSnapshot,
	defineCollection,
	defineField,
	defineSchema,
	normalizeSchema,
} from "@bbtgnn/emdash-schema-kit-core";
import { describe, expect, it } from "vitest";
import { shouldBaseline } from "../../src/apply/baseline.js";
import type { MigrationRecord } from "../../src/plugin/plugin-client.js";

function postsSnapshot() {
	return buildSnapshot(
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
}

describe("shouldBaseline", () => {
	it("is true when ledger empty and live equals snapshot (relations ignored)", () => {
		const snapshot = postsSnapshot();
		const live = {
			collections: snapshot.collections,
			blockTypes: snapshot.blockTypes,
			relations: [
				{
					slug: "ignored",
					parentCollection: "a",
					childCollection: "b",
					parentLabel: "A",
					parentLabelSingular: null,
					childLabel: "B",
					childLabelSingular: null,
					maxChildrenPerParent: null,
					maxParentsPerChild: null,
				},
			],
		};
		expect(shouldBaseline([], live, snapshot)).toBe(true);
	});

	it("is false when ledger already has migrations", () => {
		const snapshot = postsSnapshot();
		const ledger: MigrationRecord[] = [
			{
				id: "m1",
				checksum: "sha256:x",
				status: "applied",
				appliedAt: "2026-01-01T00:00:00.000Z",
				environment: "local",
				lastError: null,
			},
		];
		expect(
			shouldBaseline(
				ledger,
				{ collections: [], blockTypes: [], relations: [], menus: [] },
				snapshot,
			),
		).toBe(false);
	});

	it("is false when live differs from snapshot", () => {
		const snapshot = postsSnapshot();
		expect(
			shouldBaseline([], { collections: [], blockTypes: [], relations: [], menus: [] }, snapshot),
		).toBe(false);
	});
});
