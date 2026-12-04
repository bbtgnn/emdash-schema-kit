import { describe, expect, it } from "vitest";
import {
	type DecisionPanelAnswers,
	decisionAnswersToPayload,
	pendingToDecisionPanel,
} from "../../src/vite/decision-panel.js";
import { reduceStatusChipState, type StatusChipState } from "../../src/vite/status-chip.js";
import { SCHEMA_KIT_STATUS_EVENT, type SchemaKitStatusEvent } from "../../src/vite/wip-dev-loop.js";

const idle: StatusChipState = {
	generate: "generate: —",
	migrate: "migrate: —",
	interactive: false,
};

describe("pendingToDecisionPanel", () => {
	it("returns null when pending is absent", () => {
		expect(pendingToDecisionPanel(undefined)).toBeNull();
	});

	it("maps field and collection rename candidates to accept choices", () => {
		expect(
			pendingToDecisionPanel({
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
			}),
		).toEqual({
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
	});

	it("maps destructive targets with default maxNonEmptyValues 0", () => {
		expect(
			pendingToDecisionPanel({
				destructive: [
					{ op: "deleteField", collection: "posts", field: "body" },
					{ op: "deleteCollection", collection: "drafts" },
					{ op: "deleteMenu", menu: "main" },
				],
			}),
		).toEqual({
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
});

describe("decisionAnswersToPayload", () => {
	it("maps accepted renames to hints fields/collections", () => {
		const answers: DecisionPanelAnswers = {
			acceptedRenames: [
				{ kind: "field", hintKey: "posts.title", to: "headline" },
				{ kind: "collection", hintKey: "posts", to: "articles" },
			],
		};
		expect(decisionAnswersToPayload(answers)).toEqual({
			hints: {
				fields: { "posts.title": "headline" },
				collections: { posts: "articles" },
			},
		});
	});

	it("maps destructive max inputs to approvedImpact", () => {
		const answers: DecisionPanelAnswers = {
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
		};
		expect(decisionAnswersToPayload(answers)).toEqual({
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

	it("omits empty hint maps and empty approvedImpact", () => {
		expect(decisionAnswersToPayload({})).toEqual({});
		expect(decisionAnswersToPayload({ acceptedRenames: [], destructive: [] })).toEqual({});
	});
});

describe("reduceStatusChipState pending", () => {
	it("sets pending and interactive when status carries pending", () => {
		const event: SchemaKitStatusEvent = {
			type: SCHEMA_KIT_STATUS_EVENT,
			phase: "generate",
			status: "blocked",
			reason: "destructive",
			pending: {
				destructive: [{ op: "deleteField", collection: "posts", field: "body" }],
			},
		};
		expect(reduceStatusChipState(idle, event)).toEqual({
			generate: "generate: blocked (destructive)",
			migrate: "migrate: —",
			pending: {
				destructive: [{ op: "deleteField", collection: "posts", field: "body" }],
			},
			interactive: true,
		});
	});

	it("clears pending and interactive when a non-pending status arrives", () => {
		const withPending: StatusChipState = {
			generate: "generate: blocked (destructive)",
			migrate: "migrate: —",
			pending: {
				destructive: [{ op: "deleteField", collection: "posts", field: "body" }],
			},
			interactive: true,
		};
		const written: SchemaKitStatusEvent = {
			type: SCHEMA_KIT_STATUS_EVENT,
			phase: "generate",
			status: "written",
			migrationId: "wip",
		};
		expect(reduceStatusChipState(withPending, written)).toEqual({
			generate: "generate: written (wip)",
			migrate: "migrate: —",
			interactive: false,
		});
	});
});
