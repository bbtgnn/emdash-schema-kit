import { describe, expect, it } from "vitest";
import {
	applyChipUiStatus,
	collectChipUiAnswers,
	type DecisionPanelAnswers,
	type DecisionPanelModel,
	idleChipUiView,
	submitChipUiAnswers,
} from "../../src/vite/chip-ui.js";
import { SCHEMA_KIT_STATUS_EVENT, type SchemaKitStatusEvent } from "../../src/vite/wip-dev-loop.js";

describe("applyChipUiStatus", () => {
	it("formats generate written with migration id", () => {
		const next = applyChipUiStatus(idleChipUiView, {
			type: SCHEMA_KIT_STATUS_EVENT,
			phase: "generate",
			status: "written",
			migrationId: "20260101120000_wip",
		});
		expect(next.lines.generate).toBe("generate: written (20260101120000_wip)");
		expect(next.lines.migrate).toBe("migrate: —");
		expect(next.panelModel).toBeNull();
		expect(next.interactive).toBe(false);
	});

	it("formats destructive blocked generate", () => {
		expect(
			applyChipUiStatus(idleChipUiView, {
				type: SCHEMA_KIT_STATUS_EVENT,
				phase: "generate",
				status: "blocked",
				reason: "destructive",
				message: "Destructive changes detected",
			}).lines.generate,
		).toBe("generate: blocked (destructive)");
	});

	it("formats migrate applied with ids", () => {
		expect(
			applyChipUiStatus(idleChipUiView, {
				type: SCHEMA_KIT_STATUS_EVENT,
				phase: "migrate",
				status: "applied",
				appliedMigrationIds: ["20260101120000_wip"],
			}).lines.migrate,
		).toBe("migrate: applied (20260101120000_wip)");
	});

	it("formats migrate skipped", () => {
		expect(
			applyChipUiStatus(idleChipUiView, {
				type: SCHEMA_KIT_STATUS_EVENT,
				phase: "migrate",
				status: "skipped",
				reason: "enableMigrate",
				message: "enableMigrate: false",
			}).lines.migrate,
		).toBe("migrate: skipped (enableMigrate)");
	});

	it("keeps last generate and migrate lines independently", () => {
		const written: SchemaKitStatusEvent = {
			type: SCHEMA_KIT_STATUS_EVENT,
			phase: "generate",
			status: "written",
			migrationId: "wip",
		};
		const applied: SchemaKitStatusEvent = {
			type: SCHEMA_KIT_STATUS_EVENT,
			phase: "migrate",
			status: "applied",
			appliedMigrationIds: ["wip"],
		};
		const next = applyChipUiStatus(applyChipUiStatus(idleChipUiView, written), applied);
		expect(next).toEqual({
			lines: {
				generate: "generate: written (wip)",
				migrate: "migrate: applied (wip)",
			},
			panelModel: null,
			interactive: false,
		});
	});

	it("opens panel and interactive when status carries usable pending", () => {
		const event: SchemaKitStatusEvent = {
			type: SCHEMA_KIT_STATUS_EVENT,
			phase: "generate",
			status: "blocked",
			reason: "destructive",
			pending: {
				destructive: [{ op: "deleteField", collection: "posts", field: "body" }],
			},
		};
		expect(applyChipUiStatus(idleChipUiView, event)).toEqual({
			lines: {
				generate: "generate: blocked (destructive)",
				migrate: "migrate: —",
			},
			panelModel: {
				renames: [],
				destructive: [
					{
						op: "deleteField",
						collection: "posts",
						field: "body",
						maxNonEmptyValues: 0,
					},
				],
			},
			interactive: true,
		});
	});

	it("clears panel and interactive when a non-pending status arrives", () => {
		const open = applyChipUiStatus(idleChipUiView, {
			type: SCHEMA_KIT_STATUS_EVENT,
			phase: "generate",
			status: "blocked",
			reason: "destructive",
			pending: {
				destructive: [{ op: "deleteField", collection: "posts", field: "body" }],
			},
		});
		const written: SchemaKitStatusEvent = {
			type: SCHEMA_KIT_STATUS_EVENT,
			phase: "generate",
			status: "written",
			migrationId: "wip",
		};
		expect(applyChipUiStatus(open, written)).toEqual({
			lines: {
				generate: "generate: written (wip)",
				migrate: "migrate: —",
			},
			panelModel: null,
			interactive: false,
		});
	});

	it("maps field and collection rename candidates to accept choices", () => {
		const next = applyChipUiStatus(idleChipUiView, {
			type: SCHEMA_KIT_STATUS_EVENT,
			phase: "generate",
			status: "blocked",
			reason: "rename",
			pending: {
				renames: [
					{
						kind: "field",
						collectionSlug: "posts",
						deletedSlug: "title",
						createdSlug: "headline",
					},
					{
						kind: "collection",
						deletedSlug: "posts",
						createdSlug: "articles",
					},
				],
			},
		});
		expect(next.panelModel).toEqual({
			renames: [
				{
					kind: "field",
					hintKey: "posts.title",
					from: "title",
					to: "headline",
					collectionSlug: "posts",
				},
				{
					kind: "collection",
					hintKey: "posts",
					from: "posts",
					to: "articles",
				},
			],
			destructive: [],
		});
		expect(next.interactive).toBe(true);
	});

	it("maps destructive targets with default maxNonEmptyValues 0", () => {
		const next = applyChipUiStatus(idleChipUiView, {
			type: SCHEMA_KIT_STATUS_EVENT,
			phase: "generate",
			status: "blocked",
			reason: "destructive",
			pending: {
				destructive: [
					{ op: "deleteField", collection: "posts", field: "body" },
					{ op: "deleteCollection", collection: "drafts" },
					{ op: "deleteMenu", menu: "main" },
				],
			},
		});
		expect(next.panelModel).toEqual({
			renames: [],
			destructive: [
				{
					op: "deleteField",
					collection: "posts",
					field: "body",
					maxNonEmptyValues: 0,
				},
				{
					op: "deleteCollection",
					collection: "drafts",
					maxNonEmptyValues: 0,
				},
				{
					op: "deleteMenu",
					menu: "main",
					maxNonEmptyValues: 0,
				},
			],
		});
	});

	it("clears when pending is empty (no renames or destructive)", () => {
		const next = applyChipUiStatus(idleChipUiView, {
			type: SCHEMA_KIT_STATUS_EVENT,
			phase: "generate",
			status: "blocked",
			reason: "destructive",
			pending: {},
		});
		expect(next.panelModel).toBeNull();
		expect(next.interactive).toBe(false);
	});
});

describe("collectChipUiAnswers + submitChipUiAnswers", () => {
	const renameModel: DecisionPanelModel = {
		renames: [
			{
				kind: "field",
				hintKey: "posts.title",
				from: "title",
				to: "headline",
				collectionSlug: "posts",
			},
			{
				kind: "collection",
				hintKey: "posts",
				from: "posts",
				to: "articles",
			},
		],
		destructive: [],
	};

	const destructiveModel: DecisionPanelModel = {
		renames: [],
		destructive: [
			{
				op: "deleteField",
				collection: "posts",
				field: "body",
				maxNonEmptyValues: 0,
			},
			{
				op: "deleteCollection",
				collection: "drafts",
				maxNonEmptyValues: 0,
			},
		],
	};

	it("maps accepted renames to hints fields/collections", () => {
		const answers = collectChipUiAnswers(renameModel, {
			acceptedRenames: [
				{ kind: "field", hintKey: "posts.title", to: "headline" },
				{ kind: "collection", hintKey: "posts", to: "articles" },
			],
			maxNonEmptyRaw: [],
		});
		expect(submitChipUiAnswers(answers)).toEqual({
			hints: {
				fields: { "posts.title": "headline" },
				collections: { posts: "articles" },
			},
		});
	});

	it("parses and merges max non-empty raw onto model destructive", () => {
		const answers = collectChipUiAnswers(destructiveModel, {
			acceptedRenames: [],
			maxNonEmptyRaw: [
				{ index: 0, value: "3" },
				{ index: 1, value: "0" },
			],
		});
		expect(answers).toEqual({
			destructive: [
				{
					op: "deleteField",
					collection: "posts",
					field: "body",
					maxNonEmptyValues: 3,
				},
				{
					op: "deleteCollection",
					collection: "drafts",
					maxNonEmptyValues: 0,
				},
			],
		});
		expect(submitChipUiAnswers(answers)).toEqual({
			approvedImpact: [
				{
					op: "deleteField",
					collection: "posts",
					field: "body",
					maxNonEmptyValues: 3,
				},
				{
					op: "deleteCollection",
					collection: "drafts",
					maxNonEmptyValues: 0,
				},
			],
		});
	});

	it("clamps invalid max raw to 0", () => {
		const answers = collectChipUiAnswers(destructiveModel, {
			acceptedRenames: [],
			maxNonEmptyRaw: [
				{ index: 0, value: "-2" },
				{ index: 1, value: "nope" },
			],
		});
		expect(answers.destructive?.map((t) => t.maxNonEmptyValues)).toEqual([0, 0]);
	});

	it("omits empty hint maps and empty approvedImpact", () => {
		expect(submitChipUiAnswers({})).toEqual({});
		const empty: DecisionPanelAnswers = { acceptedRenames: [], destructive: [] };
		expect(submitChipUiAnswers(empty)).toEqual({});
	});
});
