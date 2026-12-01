export type ValidationError = {
	path: string;
	code: string;
	message: string;
};

export function error(path: string, code: string, message: string): ValidationError {
	return { path, code, message };
}
