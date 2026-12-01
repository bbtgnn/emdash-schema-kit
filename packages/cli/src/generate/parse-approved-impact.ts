import { readFile } from "node:fs/promises";
import type { ApprovedImpactInput } from "./confirm-destructive.js";

export async function parseApprovedImpact(
	raw: string,
	cwd: string,
): Promise<ApprovedImpactInput[]> {
	const trimmed = raw.trim();
	let json: string;
	if (trimmed.startsWith("[")) {
		json = trimmed;
	} else if (trimmed.startsWith("{")) {
		json = trimmed;
	} else {
		const path = trimmed.startsWith("/") ? trimmed : `${cwd}/${trimmed}`;
		json = await readFile(path, "utf8");
	}
	const parsed = JSON.parse(json) as ApprovedImpactInput | ApprovedImpactInput[];
	return Array.isArray(parsed) ? parsed : [parsed];
}
