import type { SandboxedPlugin } from "emdash/plugin";
import { z } from "zod";
import { isStatusWidgetLoad, renderStatusWidget } from "./admin-widget.js";
import { reportDrift } from "./drift.js";
import { fail } from "./errors.js";
import { getLedger, recordMigration, recordStep } from "./ledger.js";
import { acquireLock, lockStatus, releaseLock, renewLock } from "./lock.js";

const holderIdSchema = z.string().min(1).max(256);
const fenceTokenSchema = z.number().int().positive();
const ttlSchema = z.number().int().positive().optional();

const acquireInput = z.object({
	holderId: holderIdSchema,
	ttlMs: ttlSchema,
});

const renewInput = z.object({
	holderId: holderIdSchema,
	fenceToken: fenceTokenSchema,
	ttlMs: ttlSchema,
});

const releaseInput = z.object({
	holderId: holderIdSchema,
	fenceToken: fenceTokenSchema,
});

const statusInput = z.object({
	holderId: holderIdSchema.optional(),
});

const ledgerGetInput = z.object({
	environment: z.string().min(1).max(128).optional(),
});

const recordMigrationInput = z.object({
	fenceToken: fenceTokenSchema,
	id: z.string().min(1).max(256),
	checksum: z.string().min(1).max(128),
	status: z.enum(["applied", "failed", "baselined"]),
	environment: z.string().min(1).max(128),
	lastError: z.string().nullable().optional(),
	approvedBy: z.string().nullable().optional(),
	backupRef: z.string().nullable().optional(),
	appliedAt: z.string().datetime().optional(),
});

const recordStepInput = z.object({
	fenceToken: fenceTokenSchema,
	migrationId: z.string().min(1).max(256),
	stepIndex: z.number().int().nonnegative(),
	status: z.enum(["applied", "failed", "skipped"]),
	lastError: z.string().nullable().optional(),
});

const driftInput = z
	.object({
		snapshot: z.unknown().optional(),
		checksum: z.string().min(1).optional(),
	})
	.refine((value) => value.snapshot !== undefined || value.checksum !== undefined, {
		message: "snapshot or checksum required",
	});

/**
 * Sandboxed schema-kit plugin: ledger, lease lock, drift (A-04).
 * Never writes schema (A-03/A-04).
 */
const plugin: SandboxedPlugin = {
	routes: {
		health: {
			public: true,
			handler: async (_routeCtx, ctx) => {
				ctx.log.info("health route called", { pluginId: ctx.plugin.id });
				return { ok: true, pluginId: ctx.plugin.id };
			},
		},

		"lock/acquire": {
			handler: async (routeCtx, ctx) => {
				const parsed = acquireInput.safeParse(routeCtx.input);
				if (!parsed.success) {
					return fail("VALIDATION_ERROR", "Invalid lock acquire input");
				}
				return acquireLock(ctx, parsed.data.holderId, parsed.data.ttlMs);
			},
		},

		"lock/renew": {
			handler: async (routeCtx, ctx) => {
				const parsed = renewInput.safeParse(routeCtx.input);
				if (!parsed.success) {
					return fail("VALIDATION_ERROR", "Invalid lock renew input");
				}
				return renewLock(ctx, parsed.data.holderId, parsed.data.fenceToken, parsed.data.ttlMs);
			},
		},

		"lock/release": {
			handler: async (routeCtx, ctx) => {
				const parsed = releaseInput.safeParse(routeCtx.input);
				if (!parsed.success) {
					return fail("VALIDATION_ERROR", "Invalid lock release input");
				}
				return releaseLock(ctx, parsed.data.holderId, parsed.data.fenceToken);
			},
		},

		"lock/status": {
			handler: async (routeCtx, ctx) => {
				const parsed = statusInput.safeParse(routeCtx.input ?? {});
				if (!parsed.success) {
					return fail("VALIDATION_ERROR", "Invalid lock status input");
				}
				return lockStatus(ctx, parsed.data.holderId);
			},
		},

		"ledger/get": {
			handler: async (routeCtx, ctx) => {
				const parsed = ledgerGetInput.safeParse(routeCtx.input ?? {});
				if (!parsed.success) {
					return fail("VALIDATION_ERROR", "Invalid ledger get input");
				}
				return getLedger(ctx, parsed.data.environment);
			},
		},

		"ledger/record-migration": {
			handler: async (routeCtx, ctx) => {
				const parsed = recordMigrationInput.safeParse(routeCtx.input);
				if (!parsed.success) {
					return fail("VALIDATION_ERROR", "Invalid record-migration input");
				}
				const data = parsed.data;
				return recordMigration(ctx, {
					fenceToken: data.fenceToken,
					id: data.id,
					checksum: data.checksum,
					status: data.status,
					environment: data.environment,
					...(data.lastError !== undefined ? { lastError: data.lastError } : {}),
					...(data.approvedBy !== undefined ? { approvedBy: data.approvedBy } : {}),
					...(data.backupRef !== undefined ? { backupRef: data.backupRef } : {}),
					...(data.appliedAt !== undefined ? { appliedAt: data.appliedAt } : {}),
				});
			},
		},

		"ledger/record-step": {
			handler: async (routeCtx, ctx) => {
				const parsed = recordStepInput.safeParse(routeCtx.input);
				if (!parsed.success) {
					return fail("VALIDATION_ERROR", "Invalid record-step input");
				}
				const data = parsed.data;
				return recordStep(ctx, {
					fenceToken: data.fenceToken,
					migrationId: data.migrationId,
					stepIndex: data.stepIndex,
					status: data.status,
					...(data.lastError !== undefined ? { lastError: data.lastError } : {}),
				});
			},
		},

		drift: {
			handler: async (routeCtx, ctx) => {
				const parsed = driftInput.safeParse(routeCtx.input ?? {});
				if (!parsed.success) {
					return fail("VALIDATION_ERROR", "Invalid drift input");
				}
				const data = parsed.data;
				return reportDrift(ctx, {
					...(data.snapshot !== undefined ? { snapshot: data.snapshot } : {}),
					...(data.checksum !== undefined ? { checksum: data.checksum } : {}),
				});
			},
		},

		admin: {
			handler: async (routeCtx, ctx) => {
				if (isStatusWidgetLoad(routeCtx.input)) {
					return renderStatusWidget(ctx);
				}
				return { blocks: [] };
			},
		},
	},
};

export default plugin;
