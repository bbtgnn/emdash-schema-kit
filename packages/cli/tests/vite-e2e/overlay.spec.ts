import { expect, test } from "@playwright/test";
import { resolveOverlayGenerateInputs } from "../../dist/vite/overlay-answers.js";
import {
	SCHEMA_KIT_STATUS_EVENT,
	type SchemaKitStatusEvent,
} from "../../dist/vite/overlay-protocol.js";
import { startOverlayFixture, waitForViteClients } from "./overlay-fixture.js";

/**
 * Real Playwright browser e2e for the schema-kit Vite overlay.
 *
 * Prerequisites:
 *   pnpm build
 *   pnpm --filter @bbtgnn/emdash-schema-kit-cli exec playwright install chromium
 *
 * Run:
 *   pnpm --filter @bbtgnn/emdash-schema-kit-cli test:vite-e2e
 */

test.describe("schema-kit Vite overlay", () => {
	test("chip mounts, status updates, decision submit persists answers", async ({ page }) => {
		const fixture = await startOverlayFixture();
		try {
			await page.goto(fixture.url);
			const chip = page.locator("[data-emdash-schema-kit-status]");
			await expect(chip).toBeAttached();
			await expect(chip.locator("[data-phase=generate]")).toHaveText("generate: —");
			await expect(chip.locator("[data-phase=migrate]")).toHaveText("migrate: —");

			await waitForViteClients(fixture.server);

			const written: SchemaKitStatusEvent = {
				type: SCHEMA_KIT_STATUS_EVENT,
				phase: "generate",
				status: "written",
				migrationId: "20260101120000_wip",
			};
			await expect(async () => {
				fixture.pushStatus(written);
				await expect(chip.locator("[data-phase=generate]")).toHaveText(
					"generate: written (20260101120000_wip)",
					{ timeout: 1_000 },
				);
			}).toPass({ timeout: 15_000 });

			const blocked: SchemaKitStatusEvent = {
				type: SCHEMA_KIT_STATUS_EVENT,
				phase: "generate",
				status: "blocked",
				reason: "destructive",
				pending: {
					renames: [
						{
							kind: "field",
							collectionSlug: "posts",
							deletedSlug: "title",
							createdSlug: "headline",
						},
					],
					destructive: [{ op: "deleteField", collection: "posts", field: "old" }],
				},
			};
			fixture.pushStatus(blocked);

			const decision = chip.locator("[data-decision][data-open]");
			await expect(decision).toBeVisible();
			await expect(chip.locator("[data-phase=generate]")).toHaveText(
				"generate: blocked (destructive)",
			);
			await expect(decision.locator("input[data-rename]")).toBeChecked();
			await expect(decision.locator("input[data-max-non-empty]")).toHaveValue("0");

			await decision.locator('button[type="submit"]').click();

			await expect
				.poll(async () => resolveOverlayGenerateInputs(fixture.root))
				.toEqual({
					hints: { fields: { "posts.title": "headline" } },
					approvedImpact: [
						{
							op: "deleteField",
							collection: "posts",
							field: "old",
							maxNonEmptyValues: 0,
						},
					],
					yesDestructive: true,
				});

			// Answer handler notifies the WIP loop; chip should leave the blocked panel state.
			await expect(chip.locator("[data-phase=generate]")).not.toHaveText(
				"generate: blocked (destructive)",
				{ timeout: 15_000 },
			);
		} finally {
			await fixture.cleanup();
		}
	});
});
