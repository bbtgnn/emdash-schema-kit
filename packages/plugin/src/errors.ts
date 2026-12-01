import type { ErrorCode, ErrResult } from "./types.js";

export function fail(code: ErrorCode, message: string): ErrResult {
	return { ok: false, error: { code, message } };
}
