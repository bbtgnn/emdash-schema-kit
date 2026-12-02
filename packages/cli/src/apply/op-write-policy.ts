/**
 * OpWritePolicy — shared GET-before-write / alreadyHeld strategies for schema
 * REST apply. Handlers bind paths and bodies; policies own probe/compare/write
 * control flow. Internal seam of IdempotentSchemaWriter (`applyOp` stays external).
 */

export type ApplyOpResult =
	| { alreadyHeld: true; wrote: false }
	| { alreadyHeld: false; wrote: true }
	| { skipped: true; reason: string };

export type ClientResult = { data?: unknown; error?: unknown; response?: Response };

export function responseStatus(result: {
	response?: Response;
	error?: unknown;
}): number | undefined {
	if (result.response) return result.response.status;
	if (result.error && typeof result.error === "object" && "status" in result.error) {
		const status = (result.error as { status?: unknown }).status;
		return typeof status === "number" ? status : undefined;
	}
	return undefined;
}

export function isNotFound(result: ClientResult): boolean {
	return responseStatus(result) === 404;
}

export function isSuccess(result: ClientResult): boolean {
	if (result.error) return false;
	const status = responseStatus(result);
	if (status !== undefined && status >= 400) return false;
	return result.data !== undefined;
}

/** DELETE (and similar) may return 2xx with an empty body. */
export function isWriteOk(result: ClientResult): boolean {
	if (isSuccess(result)) return true;
	if (result.error) return false;
	const status = responseStatus(result);
	return status !== undefined && status >= 200 && status < 300;
}

export function unwrapData(result: { data?: unknown }): unknown {
	const data = result.data;
	if (!data || typeof data !== "object") return data;
	const rec = data as Record<string, unknown>;
	if ("data" in rec) return rec.data;
	return data;
}

/**
 * POST/create: on 409/400, re-probe; if resource now exists treat as alreadyHeld.
 */
export async function writeOrAcceptExists(
	write: () => Promise<ClientResult>,
	probeExists: () => Promise<boolean>,
): Promise<ApplyOpResult> {
	const result = await write();
	if (isSuccess(result)) {
		return { alreadyHeld: false, wrote: true };
	}
	const status = responseStatus(result);
	if (status === 409 || status === 400) {
		if (await probeExists()) {
			return { alreadyHeld: true, wrote: false };
		}
	}
	const message =
		result.error && typeof result.error === "object" && "message" in result.error
			? String((result.error as { message: unknown }).message)
			: `schema write failed (HTTP ${status ?? "unknown"})`;
	throw new Error(message);
}

/** Create-if-absent: GET success → alreadyHeld; else write with conflict accept. */
export async function createIfAbsent(args: {
	probe: () => Promise<ClientResult>;
	write: () => Promise<ClientResult>;
	probeExists: () => Promise<boolean>;
}): Promise<ApplyOpResult> {
	const get = await args.probe();
	if (!isNotFound(get) && isSuccess(get)) {
		return { alreadyHeld: true, wrote: false };
	}
	return writeOrAcceptExists(args.write, args.probeExists);
}

/**
 * Update-if-changed: GET must succeed; `isHeld(live)` → alreadyHeld; else write.
 */
export async function updateIfChanged(args: {
	probe: () => Promise<ClientResult>;
	missingMessage: string;
	isHeld: (live: unknown, get: ClientResult) => boolean;
	write: () => Promise<ClientResult>;
	writeFailedMessage: string;
}): Promise<ApplyOpResult> {
	const get = await args.probe();
	if (isNotFound(get) || !isSuccess(get)) {
		throw new Error(args.missingMessage);
	}
	const live = unwrapData(get);
	if (args.isHeld(live, get)) {
		return { alreadyHeld: true, wrote: false };
	}
	const put = await args.write();
	if (!isSuccess(put)) {
		throw new Error(args.writeFailedMessage);
	}
	return { alreadyHeld: false, wrote: true };
}

/**
 * Delete-if-present: GET 404 → alreadyHeld; else DELETE (404 race → re-probe).
 */
export async function deleteIfPresent(args: {
	probe: () => Promise<ClientResult>;
	probeFailedMessage: string;
	write: () => Promise<ClientResult>;
	writeFailedMessage: string;
}): Promise<ApplyOpResult> {
	const get = await args.probe();
	if (isNotFound(get)) {
		return { alreadyHeld: true, wrote: false };
	}
	if (!isSuccess(get)) {
		throw new Error(args.probeFailedMessage);
	}
	const del = await args.write();
	if (isWriteOk(del)) {
		return { alreadyHeld: false, wrote: true };
	}
	if (isNotFound(del)) {
		const again = await args.probe();
		if (isNotFound(again)) {
			return { alreadyHeld: false, wrote: true };
		}
	}
	throw new Error(args.writeFailedMessage);
}

/** Unconditional write (reorder, etc.): require success. */
export async function writeAlways(args: {
	write: () => Promise<ClientResult>;
	failedMessage: string;
}): Promise<ApplyOpResult> {
	const result = await args.write();
	if (!isSuccess(result)) {
		throw new Error(args.failedMessage);
	}
	return { alreadyHeld: false, wrote: true };
}
