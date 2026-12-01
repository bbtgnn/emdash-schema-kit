import type { PluginContext } from "emdash/plugin";
import { getLedger } from "./ledger.js";
import { lockStatus } from "./lock.js";
import { STATUS_WIDGET_ID } from "./types.js";

/** Plain Block Kit objects — avoid importing `@emdash-cms/blocks` (bundles React). */
type Block = Record<string, unknown>;
type BlockResponse = { blocks: Block[] };

export function isStatusWidgetLoad(input: unknown): boolean {
	if (!input || typeof input !== "object") return false;
	const record = input as Record<string, unknown>;
	return record.type === "page_load" && record.page === `widget:${STATUS_WIDGET_ID}`;
}

export async function renderStatusWidget(ctx: PluginContext): Promise<BlockResponse> {
	const ledger = await getLedger(ctx);
	const lock = await lockStatus(ctx);

	const migrationCount = ledger.ok ? ledger.migrations.length : 0;
	const stepCount = ledger.ok ? ledger.steps.length : 0;
	const applied = ledger.ok
		? ledger.migrations.filter((m) => m.status === "applied" || m.status === "baselined").length
		: 0;
	const failed = ledger.ok ? ledger.migrations.filter((m) => m.status === "failed").length : 0;

	const lockHeld = lock.ok && lock.held;
	const lockSummary = !lock.ok
		? "Lock status unavailable"
		: lockHeld && lock.lock
			? `Held by ${lock.lock.holderId} (fence ${lock.lock.fenceToken}) until ${lock.lock.expiresAt}`
			: "Lock free";

	return {
		blocks: [
			{ type: "header", text: "Schema kit" },
			{
				type: "stats",
				items: [
					{ label: "Migrations", value: migrationCount },
					{ label: "Applied / baselined", value: applied },
					{ label: "Failed", value: failed },
					{ label: "Steps", value: stepCount },
				],
			},
			{ type: "section", text: "Lease lock" },
			{
				type: "banner",
				title: lockSummary,
				variant: lockHeld ? "alert" : "default",
			},
			{ type: "section", text: "Drift" },
			{
				type: "context",
				text: "Submit a snapshot to the drift route (CLI check) to compare live schema.",
			},
		],
	};
}
