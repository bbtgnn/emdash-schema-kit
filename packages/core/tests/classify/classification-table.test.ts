import { describe, expect, it } from "vitest";
import { classifyChange } from "../../src/classify/classify.js";
import { GUIDANCE } from "../../src/classify/messages.js";
import type { DiffChange } from "../../src/diff/types.js";
import { defineBlockType } from "../../src/dsl/define-block-type.js";
import { defineCollection } from "../../src/dsl/define-collection.js";
import { defineField } from "../../src/dsl/define-field.js";
import { defineRelation } from "../../src/dsl/define-relation.js";
import { defineSchema } from "../../src/dsl/define-schema.js";
import { emptySnapshot } from "../../src/migration/empty-snapshot.js";
import { normalizeSchema } from "../../src/normalize/normalize-schema.js";
import { planMigration } from "../../src/plan-migration.js";
import { buildSnapshot } from "../../src/snapshot/build-snapshot.js";

function snap(def: ReturnType<typeof defineSchema>) {
	return buildSnapshot(normalizeSchema(def));
}

function basePostsField() {
	return defineField({ slug: "title", label: "Title", type: "string" });
}

describe("classification §5.4 + M0", () => {
	it.each([
		["safe updateField label", "label", "New Title", "safe", "updateField"],
		["destructive deleteField", "DELETE", null, "destructive", "deleteField"],
		["needs-data required flip", "required", true, "needs-data-migration", "updateField"],
		["needs-data unique flip", "unique", true, "needs-data-migration", "updateField"],
		[
			"needs-data translatable true→false",
			"translatable",
			false,
			"needs-data-migration",
			"updateField",
		],
	] as const)("%s", (_name, prop, value, expectedClass, expectedOp) => {
		if (prop === "DELETE") {
			const from = snap(
				defineSchema({
					collections: [
						defineCollection({
							slug: "posts",
							label: "Posts",
							fields: [basePostsField()],
						}),
					],
				}),
			);
			const to = snap(
				defineSchema({
					collections: [defineCollection({ slug: "posts", label: "Posts", fields: [] })],
				}),
			);
			const plan = planMigration(from, to);
			expect(plan.ops.some((o) => o.op === "deleteField" && o.class === expectedClass)).toBe(true);
			return;
		}

		const from = snap(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [basePostsField()],
					}),
				],
			}),
		);
		const field =
			prop === "label"
				? defineField({ slug: "title", label: value as string, type: "string" })
				: defineField({
						slug: "title",
						label: "Title",
						type: "string",
						...(prop === "required" ? { required: value as boolean } : {}),
						...(prop === "unique" ? { unique: value as boolean } : {}),
						...(prop === "translatable" ? { translatable: value as boolean } : {}),
					});
		const to = snap(
			defineSchema({
				collections: [defineCollection({ slug: "posts", label: "Posts", fields: [field] })],
			}),
		);
		const plan = planMigration(from, to);
		const op = plan.ops.find((o) => o.op === expectedOp);
		expect(op?.class).toBe(expectedClass);
	});

	it("safe translatable false→true", () => {
		const from = snap(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [
							defineField({ slug: "title", label: "Title", type: "string", translatable: false }),
						],
					}),
				],
			}),
		);
		const to = snap(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [
							defineField({ slug: "title", label: "Title", type: "string", translatable: true }),
						],
					}),
				],
			}),
		);
		const plan = planMigration(from, to);
		expect(plan.ops).toEqual([expect.objectContaining({ op: "updateField", class: "safe" })]);
	});

	it("safe string→text retype", () => {
		const from = snap(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [defineField({ slug: "title", label: "Title", type: "string" })],
					}),
				],
			}),
		);
		const to = snap(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [defineField({ slug: "title", label: "Title", type: "text" })],
					}),
				],
			}),
		);
		const plan = planMigration(from, to);
		expect(plan.ops).toEqual([
			expect.objectContaining({
				op: "retypeField",
				class: "safe",
				fromType: "string",
				toType: "text",
			}),
		]);
	});

	it("unsupported image→string retype", () => {
		const from = snap(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [defineField({ slug: "thumb", label: "Thumb", type: "image" })],
					}),
				],
			}),
		);
		const to = snap(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [defineField({ slug: "thumb", label: "Thumb", type: "string" })],
					}),
				],
			}),
		);
		const plan = planMigration(from, to);
		expect(plan.ops).toHaveLength(0);
		expect(plan.unsupported.length).toBeGreaterThan(0);
	});

	it("safe createCollection from empty", () => {
		const plan = planMigration(
			emptySnapshot(),
			snap(
				defineSchema({
					collections: [defineCollection({ slug: "posts", label: "Posts", fields: [] })],
				}),
			),
		);
		expect(plan.ops).toEqual([expect.objectContaining({ op: "createCollection", class: "safe" })]);
	});

	it("classifyChange direct: createCollection", () => {
		const collection = snap(
			defineSchema({ collections: [defineCollection({ slug: "x", label: "X", fields: [] })] }),
		).collections[0];
		if (collection === undefined) {
			throw new Error("expected collection");
		}
		const change: DiffChange = {
			kind: "collectionCreated",
			collection,
		};
		expect(classifyChange(change).ops[0]).toMatchObject({ op: "createCollection", class: "safe" });
	});

	it.each([
		["destructive deleteCollection", "deleteCollection", "destructive"],
		["safe createRelation", "createRelation", "safe"],
		["safe reorderFields", "reorderFields", "safe"],
		["safe collection sortOrder (exact updateCollection)", "updateCollection", "safe"],
	] as const)("%s", (_name, expectedOp, expectedClass) => {
		if (expectedOp === "deleteCollection") {
			const from = snap(
				defineSchema({
					collections: [
						defineCollection({ slug: "posts", label: "Posts", fields: [] }),
						defineCollection({ slug: "pages", label: "Pages", fields: [] }),
					],
				}),
			);
			const to = snap(
				defineSchema({
					collections: [defineCollection({ slug: "pages", label: "Pages", fields: [] })],
				}),
			);
			const plan = planMigration(from, to);
			expect(plan.ops.some((o) => o.op === expectedOp && o.class === expectedClass)).toBe(true);
			return;
		}
		if (expectedOp === "createRelation") {
			const from = snap(
				defineSchema({
					collections: [
						defineCollection({ slug: "posts", label: "Posts", fields: [] }),
						defineCollection({ slug: "authors", label: "Authors", fields: [] }),
					],
				}),
			);
			const to = snap(
				defineSchema({
					collections: [
						defineCollection({ slug: "posts", label: "Posts", fields: [] }),
						defineCollection({ slug: "authors", label: "Authors", fields: [] }),
					],
					relations: [
						defineRelation({
							slug: "post_authors",
							parentCollection: "posts",
							childCollection: "authors",
							parentLabel: "Posts",
							childLabel: "Authors",
						}),
					],
				}),
			);
			const plan = planMigration(from, to);
			expect(plan.ops).toEqual([expect.objectContaining({ op: expectedOp, class: expectedClass })]);
			return;
		}
		if (expectedOp === "reorderFields") {
			const from = snap(
				defineSchema({
					collections: [
						defineCollection({
							slug: "posts",
							label: "Posts",
							fields: [
								defineField({ slug: "a", label: "A", type: "string" }),
								defineField({ slug: "b", label: "B", type: "string" }),
							],
						}),
					],
				}),
			);
			const to = snap(
				defineSchema({
					collections: [
						defineCollection({
							slug: "posts",
							label: "Posts",
							fields: [
								defineField({ slug: "b", label: "B", type: "string" }),
								defineField({ slug: "a", label: "A", type: "string" }),
							],
						}),
					],
				}),
			);
			const plan = planMigration(from, to);
			expect(plan.ops).toEqual([expect.objectContaining({ op: expectedOp, class: expectedClass })]);
			return;
		}
		const from = snap(
			defineSchema({
				collections: [
					defineCollection({ slug: "posts", label: "Posts", fields: [], sortOrder: 1 }),
					defineCollection({ slug: "pages", label: "Pages", fields: [], sortOrder: 0 }),
				],
			}),
		);
		const to = snap(
			defineSchema({
				collections: [
					defineCollection({ slug: "posts", label: "Posts", fields: [], sortOrder: 0 }),
					defineCollection({ slug: "pages", label: "Pages", fields: [], sortOrder: 1 }),
				],
			}),
		);
		const plan = planMigration(from, to);
		// Exact per-collection sortOrder; never reorderCollections (server renumbers 0..n-1).
		expect(plan.ops).toEqual([
			expect.objectContaining({
				op: expectedOp,
				class: expectedClass,
				collectionSlug: "pages",
				patch: { sortOrder: 1 },
			}),
			expect.objectContaining({
				op: expectedOp,
				class: expectedClass,
				collectionSlug: "posts",
				patch: { sortOrder: 0 },
			}),
		]);
	});

	it.each([
		["relation deleted", "deleted"],
		["relation updated label", "updated"],
	] as const)("%s unsupported", (_name, mode) => {
		const baseRelation = defineRelation({
			slug: "post_authors",
			parentCollection: "posts",
			childCollection: "authors",
			parentLabel: "Posts",
			childLabel: "Authors",
		});
		const withRelation = defineSchema({
			collections: [
				defineCollection({ slug: "posts", label: "Posts", fields: [] }),
				defineCollection({ slug: "authors", label: "Authors", fields: [] }),
			],
			relations: [baseRelation],
		});
		const from = snap(withRelation);
		const to =
			mode === "deleted"
				? snap(
						defineSchema({
							collections: [
								defineCollection({ slug: "posts", label: "Posts", fields: [] }),
								defineCollection({ slug: "authors", label: "Authors", fields: [] }),
							],
						}),
					)
				: snap(
						defineSchema({
							collections: [
								defineCollection({ slug: "posts", label: "Posts", fields: [] }),
								defineCollection({ slug: "authors", label: "Authors", fields: [] }),
							],
							relations: [defineRelation({ ...baseRelation, childLabel: "Writers" })],
						}),
					);
		const plan = planMigration(from, to);
		expect(plan.ops).toHaveLength(0);
		expect(plan.unsupported.some((u) => u.guidance === GUIDANCE.unsupportedRelationEdit)).toBe(
			true,
		);
	});

	it("unsupported reference target change", () => {
		const from = snap(
			defineSchema({
				collections: [
					defineCollection({ slug: "authors", label: "Authors", fields: [] }),
					defineCollection({ slug: "pages", label: "Pages", fields: [] }),
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [
							defineField({
								slug: "author",
								label: "Author",
								type: "reference",
								validation: { targetCollection: "authors" },
							}),
						],
					}),
				],
			}),
		);
		const to = snap(
			defineSchema({
				collections: [
					defineCollection({ slug: "authors", label: "Authors", fields: [] }),
					defineCollection({ slug: "pages", label: "Pages", fields: [] }),
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [
							defineField({
								slug: "author",
								label: "Author",
								type: "reference",
								validation: { targetCollection: "pages" },
							}),
						],
					}),
				],
			}),
		);
		const plan = planMigration(from, to);
		expect(plan.ops).toHaveLength(0);
		expect(plan.unsupported.some((u) => u.guidance === GUIDANCE.unsupportedReferenceTarget)).toBe(
			true,
		);
	});

	const heroBlockFields = [defineField({ slug: "heading", label: "Heading", type: "string" })];
	const heroV2Fields = [
		defineField({ slug: "heading", label: "Heading", type: "string" }),
		defineField({ slug: "sub", label: "Sub", type: "string" }),
	];

	it.each([
		["safe block label", "label", "safe", "compatibleUpdateBlockType"],
		["safe currentVersion activation", "currentVersion", "safe", "activateBlockTypeVersion"],
		["safe active optional field amend", "versions", "safe", "compatibleUpdateBlockType"],
	] as const)("%s", (_name, mode, expectedClass, expectedOp) => {
		const baseBlock = defineBlockType({
			slug: "hero",
			label: "Hero",
			currentVersion: 1,
			versions: [
				{ version: 1, fields: heroBlockFields },
				{ version: 2, fields: heroV2Fields },
			],
		});
		const from = snap(
			defineSchema({
				blockTypes: [baseBlock],
				collections: [defineCollection({ slug: "pages", label: "Pages", fields: [] })],
			}),
		);
		let toBlock = baseBlock;
		if (mode === "label") {
			toBlock = defineBlockType({ ...baseBlock, label: "Hero section" });
		} else if (mode === "currentVersion") {
			toBlock = defineBlockType({ ...baseBlock, currentVersion: 2 });
		} else {
			toBlock = defineBlockType({
				...baseBlock,
				versions: [
					{
						version: 1,
						fields: [
							...heroBlockFields,
							defineField({ slug: "cta", label: "CTA", type: "string" }),
						],
					},
					{ version: 2, fields: heroV2Fields },
				],
			});
		}
		const to = snap(
			defineSchema({
				blockTypes: [toBlock],
				collections: [defineCollection({ slug: "pages", label: "Pages", fields: [] })],
			}),
		);
		const plan = planMigration(from, to);
		expect(plan.ops).toEqual([expect.objectContaining({ op: expectedOp, class: expectedClass })]);
		if (expectedOp === "activateBlockTypeVersion") {
			expect(plan.deferredMigrateBlocks).toEqual([
				expect.objectContaining({ blockTypeSlug: "hero" }),
			]);
		}
	});

	it("createBlockTypeVersion for new inactive version", () => {
		const fromBlock = defineBlockType({
			slug: "hero",
			label: "Hero",
			currentVersion: 1,
			versions: [{ version: 1, fields: heroBlockFields }],
		});
		const from = snap(
			defineSchema({
				blockTypes: [fromBlock],
				collections: [defineCollection({ slug: "pages", label: "Pages", fields: [] })],
			}),
		);
		const to = snap(
			defineSchema({
				blockTypes: [
					defineBlockType({
						...fromBlock,
						versions: [
							{ version: 1, fields: heroBlockFields },
							{ version: 2, fields: heroV2Fields },
						],
					}),
				],
				collections: [defineCollection({ slug: "pages", label: "Pages", fields: [] })],
			}),
		);
		const plan = planMigration(from, to);
		expect(plan.ops).toEqual([
			expect.objectContaining({
				op: "createBlockTypeVersion",
				class: "safe",
				blockTypeSlug: "hero",
				version: 2,
			}),
		]);
		expect(plan.deferredMigrateBlocks).toEqual([]);
	});

	it("create + activate when currentVersion bumps to new version", () => {
		const fromBlock = defineBlockType({
			slug: "hero",
			label: "Hero",
			currentVersion: 1,
			versions: [{ version: 1, fields: heroBlockFields }],
		});
		const from = snap(
			defineSchema({
				blockTypes: [fromBlock],
				collections: [defineCollection({ slug: "pages", label: "Pages", fields: [] })],
			}),
		);
		const to = snap(
			defineSchema({
				blockTypes: [
					defineBlockType({
						...fromBlock,
						currentVersion: 2,
						versions: [
							{ version: 1, fields: heroBlockFields },
							{ version: 2, fields: heroV2Fields },
						],
					}),
				],
				collections: [defineCollection({ slug: "pages", label: "Pages", fields: [] })],
			}),
		);
		const plan = planMigration(from, to);
		expect(plan.ops.map((o) => o.op)).toEqual([
			"createBlockTypeVersion",
			"activateBlockTypeVersion",
		]);
		expect(plan.deferredMigrateBlocks).toEqual([
			expect.objectContaining({ blockTypeSlug: "hero" }),
		]);
	});

	it("unsupported inplace breaking active amend", () => {
		const fromBlock = defineBlockType({
			slug: "hero",
			label: "Hero",
			currentVersion: 1,
			versions: [{ version: 1, fields: heroBlockFields }],
		});
		const from = snap(
			defineSchema({
				blockTypes: [fromBlock],
				collections: [defineCollection({ slug: "pages", label: "Pages", fields: [] })],
			}),
		);
		const to = snap(
			defineSchema({
				blockTypes: [
					defineBlockType({
						...fromBlock,
						versions: [
							{
								version: 1,
								fields: [defineField({ slug: "heading", label: "Heading", type: "text" })],
							},
						],
					}),
				],
				collections: [defineCollection({ slug: "pages", label: "Pages", fields: [] })],
			}),
		);
		const plan = planMigration(from, to);
		expect(plan.ops).toHaveLength(0);
		expect(plan.unsupported.some((u) => u.reason === "block-breaking-inplace")).toBe(true);
		expect(plan.unsupported.some((u) => u.guidance === GUIDANCE.unsupportedBlockBreaking)).toBe(
			true,
		);
	});

	it("unsupported non-contiguous version gap", () => {
		const fromBlock = defineBlockType({
			slug: "hero",
			label: "Hero",
			currentVersion: 1,
			versions: [{ version: 1, fields: heroBlockFields }],
		});
		const from = snap(
			defineSchema({
				blockTypes: [fromBlock],
				collections: [defineCollection({ slug: "pages", label: "Pages", fields: [] })],
			}),
		);
		const to = snap(
			defineSchema({
				blockTypes: [
					defineBlockType({
						slug: "hero",
						label: "Hero",
						currentVersion: 1,
						versions: [
							{ version: 1, fields: heroBlockFields },
							{ version: 3, fields: heroV2Fields },
						],
					}),
				],
				collections: [defineCollection({ slug: "pages", label: "Pages", fields: [] })],
			}),
		);
		const plan = planMigration(from, to);
		expect(plan.ops).toHaveLength(0);
		expect(plan.unsupported.some((u) => u.reason === "block-version-shape")).toBe(true);
	});

	it("unsupported multiple new versions", () => {
		const fromBlock = defineBlockType({
			slug: "hero",
			label: "Hero",
			currentVersion: 1,
			versions: [{ version: 1, fields: heroBlockFields }],
		});
		const from = snap(
			defineSchema({
				blockTypes: [fromBlock],
				collections: [defineCollection({ slug: "pages", label: "Pages", fields: [] })],
			}),
		);
		const to = snap(
			defineSchema({
				blockTypes: [
					defineBlockType({
						slug: "hero",
						label: "Hero",
						currentVersion: 1,
						versions: [
							{ version: 1, fields: heroBlockFields },
							{ version: 2, fields: heroV2Fields },
							{
								version: 3,
								fields: [
									...heroV2Fields,
									defineField({ slug: "extra", label: "Extra", type: "string" }),
								],
							},
						],
					}),
				],
				collections: [defineCollection({ slug: "pages", label: "Pages", fields: [] })],
			}),
		);
		const plan = planMigration(from, to);
		expect(plan.ops).toHaveLength(0);
		expect(plan.unsupported.some((u) => u.reason === "block-version-shape")).toBe(true);
	});

	it("unsupported retained version amend", () => {
		const fromBlock = defineBlockType({
			slug: "hero",
			label: "Hero",
			currentVersion: 2,
			versions: [
				{ version: 1, fields: heroBlockFields },
				{ version: 2, fields: heroV2Fields },
			],
		});
		const from = snap(
			defineSchema({
				blockTypes: [fromBlock],
				collections: [defineCollection({ slug: "pages", label: "Pages", fields: [] })],
			}),
		);
		const to = snap(
			defineSchema({
				blockTypes: [
					defineBlockType({
						...fromBlock,
						versions: [
							{
								version: 1,
								fields: [
									...heroBlockFields,
									defineField({ slug: "cta", label: "CTA", type: "string" }),
								],
							},
							{ version: 2, fields: heroV2Fields },
						],
					}),
				],
				collections: [defineCollection({ slug: "pages", label: "Pages", fields: [] })],
			}),
		);
		const plan = planMigration(from, to);
		expect(plan.ops).toHaveLength(0);
		expect(plan.unsupported.some((u) => u.reason === "block-retained-amend")).toBe(true);
	});

	it("unsupported compatible active amend + currentVersion activate in one diff", () => {
		const fromBlock = defineBlockType({
			slug: "hero",
			label: "Hero",
			currentVersion: 1,
			versions: [
				{ version: 1, fields: heroBlockFields },
				{ version: 2, fields: heroV2Fields },
			],
		});
		const from = snap(
			defineSchema({
				blockTypes: [fromBlock],
				collections: [defineCollection({ slug: "pages", label: "Pages", fields: [] })],
			}),
		);
		const to = snap(
			defineSchema({
				blockTypes: [
					defineBlockType({
						slug: "hero",
						label: "Hero",
						currentVersion: 2,
						versions: [
							{
								version: 1,
								fields: [
									...heroBlockFields,
									defineField({ slug: "cta", label: "CTA", type: "string" }),
								],
							},
							{ version: 2, fields: heroV2Fields },
						],
					}),
				],
				collections: [defineCollection({ slug: "pages", label: "Pages", fields: [] })],
			}),
		);
		const plan = planMigration(from, to);
		expect(plan.ops).toHaveLength(0);
		expect(plan.unsupported.some((u) => u.reason === "block-amend-and-activate")).toBe(true);
		expect(plan.unsupported.some((u) => u.guidance === GUIDANCE.unsupportedBlockBreaking)).toBe(
			true,
		);
	});

	it("createField hints optionalDefaultNeedsBackfill", () => {
		const from = snap(
			defineSchema({
				collections: [defineCollection({ slug: "posts", label: "Posts", fields: [] })],
			}),
		);
		const to = snap(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [
							defineField({
								slug: "status",
								label: "Status",
								type: "string",
								defaultValue: "draft",
							}),
						],
					}),
				],
			}),
		);
		const plan = planMigration(from, to);
		expect(plan.ops[0]).toMatchObject({
			op: "createField",
			class: "safe",
			hints: { optionalDefaultNeedsBackfill: true },
		});
	});
});
