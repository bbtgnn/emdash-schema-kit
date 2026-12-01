import type { PluginContext } from "emdash/plugin";
import { fail } from "./errors.js";
import {
	DEFAULT_LOCK_TTL_MS,
	LOCK_KV_KEY,
	type LockRecord,
	MAX_LOCK_TTL_MS,
	MIN_LOCK_TTL_MS,
	type RouteResult,
} from "./types.js";

function clampTtl(ttlMs: number | undefined): number {
	const raw = ttlMs ?? DEFAULT_LOCK_TTL_MS;
	if (!Number.isFinite(raw)) return DEFAULT_LOCK_TTL_MS;
	return Math.min(MAX_LOCK_TTL_MS, Math.max(MIN_LOCK_TTL_MS, Math.trunc(raw)));
}

function isExpired(lock: LockRecord, nowMs: number): boolean {
	const expires = Date.parse(lock.expiresAt);
	return !Number.isFinite(expires) || expires <= nowMs;
}

function lockView(lock: LockRecord | null, holderId?: string) {
	if (!lock) {
		return { held: false as const, lock: null, heldByCaller: false };
	}
	return {
		held: true as const,
		lock,
		heldByCaller: holderId !== undefined && lock.holderId === holderId,
	};
}

export async function lockStatus(
	ctx: PluginContext,
	holderId?: string,
): Promise<RouteResult<{ held: boolean; lock: LockRecord | null; heldByCaller: boolean }>> {
	const current = await ctx.kv.get<LockRecord>(LOCK_KV_KEY);
	const now = Date.now();
	if (!current || isExpired(current, now)) {
		return { ok: true, ...lockView(null, holderId) };
	}
	return { ok: true, ...lockView(current, holderId) };
}

export async function acquireLock(
	ctx: PluginContext,
	holderId: string,
	ttlMs?: number,
): Promise<
	RouteResult<{
		acquired: boolean;
		fenceToken?: number;
		lock: LockRecord;
	}>
> {
	const ttl = clampTtl(ttlMs);
	const now = Date.now();
	const versioned = await ctx.kv.getVersioned<LockRecord>(LOCK_KV_KEY);
	const existing = versioned?.value ?? null;

	if (existing && !isExpired(existing, now) && existing.holderId !== holderId) {
		return {
			ok: true,
			acquired: false,
			lock: existing,
		};
	}

	const next: LockRecord = {
		holderId,
		fenceToken: (existing?.fenceToken ?? 0) + 1,
		acquiredAt: new Date(now).toISOString(),
		expiresAt: new Date(now + ttl).toISOString(),
	};

	const result = await ctx.kv.compareAndSet(LOCK_KV_KEY, versioned?.revision ?? null, next);

	if (!result.applied) {
		const again = await ctx.kv.get<LockRecord>(LOCK_KV_KEY);
		if (again && !isExpired(again, Date.now())) {
			return { ok: true, acquired: false, lock: again };
		}
		return fail("LOCK_HELD", "Lock changed during acquire; retry");
	}

	return { ok: true, acquired: true, fenceToken: next.fenceToken, lock: next };
}

export async function renewLock(
	ctx: PluginContext,
	holderId: string,
	fenceToken: number,
	ttlMs?: number,
): Promise<RouteResult<{ renewed: boolean; lock: LockRecord | null }>> {
	const ttl = clampTtl(ttlMs);
	const now = Date.now();
	const versioned = await ctx.kv.getVersioned<LockRecord>(LOCK_KV_KEY);
	const existing = versioned?.value ?? null;

	if (!existing || isExpired(existing, now)) {
		return fail("LOCK_REQUIRED", "No active lock to renew");
	}
	if (existing.holderId !== holderId || existing.fenceToken !== fenceToken) {
		return fail("STALE_FENCE", "Fence token or holder does not match current lock");
	}

	const next: LockRecord = {
		...existing,
		expiresAt: new Date(now + ttl).toISOString(),
	};

	const revision = versioned?.revision;
	if (!revision) {
		return fail("LOCK_REQUIRED", "No active lock to renew");
	}
	const result = await ctx.kv.compareAndSet(LOCK_KV_KEY, revision, next);
	if (!result.applied) {
		return fail("STALE_FENCE", "Lock changed during renew");
	}
	return { ok: true, renewed: true, lock: next };
}

export async function releaseLock(
	ctx: PluginContext,
	holderId: string,
	fenceToken: number,
): Promise<RouteResult<{ released: boolean; lock: LockRecord | null }>> {
	const versioned = await ctx.kv.getVersioned<LockRecord>(LOCK_KV_KEY);
	const existing = versioned?.value ?? null;
	if (!existing) {
		return { ok: true, released: false, lock: null };
	}
	if (existing.holderId !== holderId || existing.fenceToken !== fenceToken) {
		return { ok: true, released: false, lock: existing };
	}

	const revision = versioned?.revision;
	if (!revision) {
		return { ok: true, released: false, lock: existing };
	}
	const result = await ctx.kv.compareAndDelete(LOCK_KV_KEY, revision);
	return { ok: true, released: result.applied, lock: result.applied ? null : existing };
}

export async function assertActiveFence(
	ctx: PluginContext,
	fenceToken: number,
): Promise<RouteResult<{ lock: LockRecord }>> {
	const current = await ctx.kv.get<LockRecord>(LOCK_KV_KEY);
	const now = Date.now();
	if (!current || isExpired(current, now)) {
		return fail("LOCK_REQUIRED", "Active migrate lock required for ledger writes");
	}
	if (current.fenceToken !== fenceToken) {
		return fail("STALE_FENCE", "Stale fence token rejected");
	}
	return { ok: true, lock: current };
}
