import { describe, expect, it } from "vitest";
import { getPackageName, PACKAGE_NAME } from "../src/index.js";

describe("@bbtgnn/emdash-schema-kit-core smoke", () => {
	it("exports a stable package name", () => {
		expect(PACKAGE_NAME).toBe("@bbtgnn/emdash-schema-kit-core");
		expect(getPackageName()).toBe(PACKAGE_NAME);
	});
});
