import { describe, expect, it } from "vitest";
import { createSchemaKitClient } from "../src/client.js";

describe("@bbtgnn/emdash-schema-kit-cli smoke", () => {
	it("creates a typed client factory", () => {
		const client = createSchemaKitClient({
			baseUrl: "http://127.0.0.1:4321",
			token: "test-token",
		});
		expect(client).toBeDefined();
		expect(typeof client.GET).toBe("function");
	});
});
