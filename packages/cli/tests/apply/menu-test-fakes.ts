import type { NormalizedMenuItem } from "@bbtgnn/emdash-schema-kit-core";

export type Call = { method: string; path: string; body?: unknown; params?: unknown };

export function mockClient(
	handler: (call: Call) => Promise<{ data?: unknown; error?: unknown; response: Response }>,
) {
	const calls: Call[] = [];
	const invoke = async (
		method: string,
		path: string,
		init?: { body?: unknown; params?: unknown },
	) => {
		const call: Call = {
			method,
			path,
			...(init?.body !== undefined ? { body: init.body } : {}),
			...(init?.params !== undefined ? { params: init.params } : {}),
		};
		calls.push(call);
		return handler(call);
	};
	return {
		calls,
		client: {
			GET: (path: string, init?: { params?: unknown }) => invoke("GET", path, init),
			POST: (path: string, init?: { body?: unknown; params?: unknown }) =>
				invoke("POST", path, init),
			PUT: (path: string, init?: { body?: unknown; params?: unknown }) => invoke("PUT", path, init),
			DELETE: (path: string, init?: { params?: unknown }) => invoke("DELETE", path, init),
		},
	};
}

export const homeItem: NormalizedMenuItem = {
	type: "custom",
	label: "Home",
	url: "/",
	ref: null,
	collection: null,
	target: null,
	titleAttr: null,
	cssClasses: null,
	children: [],
};
