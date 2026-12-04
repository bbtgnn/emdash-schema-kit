import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	resolveOverlayGenerateInputs,
	SCHEMA_KIT_ANSWER_EVENT,
	writeOverlayAnswers,
} from "../../src/vite/overlay-answers.js";
import { createTempWorkspace } from "../helpers/workspace.js";

/** Durability layout pinned here only — path helpers are module-private. */
function hintsPath(root: string): string {
	return join(root, ".schema-kit", "overlay", "hints.json");
}

function approvedImpactPath(root: string): string {
	return join(root, ".schema-kit", "overlay", "approved-impact.json");
}

describe("overlay answers", () => {
	it("exports schema-kit:answer event name", () => {
		expect(SCHEMA_KIT_ANSWER_EVENT).toBe("schema-kit:answer");
	});

	it("writeOverlayAnswers persists hints.json in CLI --hints shape", async () => {
		const { root, cleanup } = await createTempWorkspace();
		try {
			await writeOverlayAnswers(root, {
				hints: { fields: { "posts.title": "headline" } },
			});

			const raw = await readFile(hintsPath(root), "utf8");
			expect(JSON.parse(raw)).toEqual({ fields: { "posts.title": "headline" } });
		} finally {
			await cleanup();
		}
	});

	it("writeOverlayAnswers persists approved-impact.json in CLI shape", async () => {
		const { root, cleanup } = await createTempWorkspace();
		try {
			await writeOverlayAnswers(root, {
				approvedImpact: [
					{ op: "deleteField", collection: "posts", field: "body", maxNonEmptyValues: 0 },
				],
			});

			const raw = await readFile(approvedImpactPath(root), "utf8");
			expect(JSON.parse(raw)).toEqual([
				{ op: "deleteField", collection: "posts", field: "body", maxNonEmptyValues: 0 },
			]);
		} finally {
			await cleanup();
		}
	});

	it("resolveOverlayGenerateInputs returns path strings; approved-impact implies yesDestructive", async () => {
		const { root, cleanup } = await createTempWorkspace();
		try {
			await writeOverlayAnswers(root, {
				hints: { collections: { posts: "articles" } },
				approvedImpact: [{ collection: "posts", field: "body", maxNonEmptyValues: 3 }],
			});

			const inputs = await resolveOverlayGenerateInputs(root);
			expect(inputs).toEqual({
				hints: hintsPath(root),
				approvedImpact: approvedImpactPath(root),
				yesDestructive: true,
			});
		} finally {
			await cleanup();
		}
	});

	it("resolveOverlayGenerateInputs omits missing files", async () => {
		const { root, cleanup } = await createTempWorkspace();
		try {
			expect(await resolveOverlayGenerateInputs(root)).toEqual({});

			await writeOverlayAnswers(root, {
				hints: { fields: { "posts.a": "b" } },
			});
			expect(await resolveOverlayGenerateInputs(root)).toEqual({
				hints: hintsPath(root),
			});
		} finally {
			await cleanup();
		}
	});

	it("rename-only submit after destructive approve drops yesDestructive + impact", async () => {
		const { root, cleanup } = await createTempWorkspace();
		try {
			await writeOverlayAnswers(root, {
				hints: { fields: { "posts.a": "b" } },
				approvedImpact: [
					{ op: "deleteField", collection: "posts", field: "body", maxNonEmptyValues: 0 },
				],
			});
			expect(await resolveOverlayGenerateInputs(root)).toEqual({
				hints: hintsPath(root),
				approvedImpact: approvedImpactPath(root),
				yesDestructive: true,
			});

			await writeOverlayAnswers(root, {
				hints: { fields: { "posts.title": "headline" } },
			});

			expect(await resolveOverlayGenerateInputs(root)).toEqual({
				hints: hintsPath(root),
			});
			await expect(readFile(approvedImpactPath(root), "utf8")).rejects.toMatchObject({
				code: "ENOENT",
			});
		} finally {
			await cleanup();
		}
	});
});
