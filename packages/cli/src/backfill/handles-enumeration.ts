import type { BackfillStep } from "@bbtgnn/emdash-schema-kit-core";
import type {
	BackfillCtx,
	BackfillReport,
	CustomMapEntryModule,
	CustomRunModule,
} from "./types.js";

function isRunModule(mod: CustomMapEntryModule | CustomRunModule): mod is CustomRunModule {
	return typeof (mod as CustomRunModule).run === "function";
}

/**
 * Custom step that owns locale×page enumeration (escape hatch).
 * Returns true when handled — caller must return `report` without the default loop.
 */
export async function tryHandlesEnumeration(
	step: BackfillStep,
	ctx: BackfillCtx,
	report: BackfillReport,
): Promise<boolean> {
	if (step.kind !== "custom" || !step.handlesEnumeration) return false;

	if (!step.module || !ctx.loadCustomModule) {
		report.errors.push({
			id: step.id,
			message: "custom handlesEnumeration requires module + loadCustomModule",
		});
		return true;
	}

	const mod = await ctx.loadCustomModule(step.module);
	if (!isRunModule(mod)) {
		report.errors.push({
			id: step.id,
			message: "handlesEnumeration custom module must export run(ctx)",
		});
		return true;
	}

	await mod.run({
		content: ctx.content,
		locales: ctx.locales,
		collection: step.collection,
		step,
		report,
		...(ctx.renewLock !== undefined ? { renewLock: ctx.renewLock } : {}),
	});
	return true;
}
