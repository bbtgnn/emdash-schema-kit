/**
 * Structured content API failure (status + optional EmDash error code).
 */
export class ContentHttpError extends Error {
	readonly status: number;
	readonly code?: string;

	constructor(message: string, status: number, code?: string) {
		super(message);
		this.name = "ContentHttpError";
		this.status = status;
		if (code !== undefined) this.code = code;
	}
}

export function isContentHttpError(err: unknown): err is ContentHttpError {
	return err instanceof ContentHttpError;
}

export function extractApiErrorMessage(
	error: unknown,
	fallback: string,
): { message: string; code?: string } {
	if (error && typeof error === "object") {
		if ("error" in error) {
			const nested = (error as { error?: unknown }).error;
			if (nested && typeof nested === "object") {
				const code =
					"code" in nested && typeof (nested as { code: unknown }).code === "string"
						? (nested as { code: string }).code
						: undefined;
				const message =
					"message" in nested && typeof (nested as { message: unknown }).message === "string"
						? (nested as { message: string }).message
						: fallback;
				return code !== undefined ? { message, code } : { message };
			}
		}
		if ("message" in error && typeof (error as { message: unknown }).message === "string") {
			const code =
				"code" in error && typeof (error as { code: unknown }).code === "string"
					? (error as { code: string }).code
					: undefined;
			return code !== undefined
				? { message: (error as { message: string }).message, code }
				: { message: (error as { message: string }).message };
		}
	}
	return { message: fallback };
}
