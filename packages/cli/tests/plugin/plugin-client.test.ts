import { describe, expect, it, vi } from "vitest";
import { createPluginClient } from "../../src/plugin/plugin-client.js";

describe("createPluginClient", () => {
	it("POSTs lock/acquire with bearer auth and parses ok envelope", async () => {
		const fetchMock = vi.fn(async () =>
			Response.json({
				ok: true,
				acquired: true,
				fenceToken: 3,
				lock: {
					holderId: "h1",
					fenceToken: 3,
					expiresAt: "2026-01-01T00:05:00.000Z",
					acquiredAt: "2026-01-01T00:00:00.000Z",
				},
			}),
		);
		const client = createPluginClient({
			baseUrl: "http://127.0.0.1:4321",
			token: "tok",
			fetch: fetchMock as unknown as typeof fetch,
		});

		const result = await client.lockAcquire({ holderId: "h1", ttlMs: 60_000 });
		expect(result).toMatchObject({ ok: true, acquired: true, fenceToken: 3 });
		expect(fetchMock).toHaveBeenCalledOnce();
		const firstCall = fetchMock.mock.calls[0];
		expect(firstCall).toBeDefined();
		const [url, init] = firstCall ?? [];
		expect(url).toBe("http://127.0.0.1:4321/_emdash/api/plugins/schema-kit/lock/acquire");
		expect(init?.method).toBe("POST");
		expect(init?.headers).toMatchObject({
			Authorization: "Bearer tok",
			"Content-Type": "application/json",
		});
		expect(JSON.parse(String(init?.body))).toEqual({ holderId: "h1", ttlMs: 60_000 });
	});

	it("parses ledger/get and error envelopes", async () => {
		const fetchMock = vi
			.fn()
			.mockResolvedValueOnce(
				Response.json({
					ok: true,
					migrations: [
						{
							id: "m1",
							checksum: "sha256:abc",
							status: "applied",
							appliedAt: "2026-01-01T00:00:00.000Z",
							environment: "local",
							lastError: null,
						},
					],
					steps: [],
				}),
			)
			.mockResolvedValueOnce(
				Response.json({
					ok: false,
					error: { code: "STALE_FENCE", message: "Fence mismatch" },
				}),
			);

		const client = createPluginClient({
			baseUrl: "http://example.com/",
			token: "t",
			fetch: fetchMock as unknown as typeof fetch,
		});

		const ledger = await client.ledgerGet({ environment: "local" });
		expect(ledger).toMatchObject({ ok: true, migrations: [{ id: "m1" }], steps: [] });

		const failed = await client.ledgerRecordStep({
			fenceToken: 1,
			migrationId: "m1",
			stepIndex: 0,
			status: "applied",
		});
		expect(failed).toEqual({
			ok: false,
			error: { code: "STALE_FENCE", message: "Fence mismatch" },
		});
	});

	it("unwraps EmDash { success, data } REST envelope around plugin bodies", async () => {
		const fetchMock = vi.fn(async () =>
			Response.json({
				success: true,
				data: {
					ok: true,
					migrations: [],
					steps: [],
				},
			}),
		);
		const client = createPluginClient({
			baseUrl: "http://127.0.0.1:4321",
			token: "tok",
			fetch: fetchMock as unknown as typeof fetch,
		});
		const ledger = await client.ledgerGet({ environment: "local" });
		expect(ledger).toEqual({ ok: true, migrations: [], steps: [] });
	});
});
