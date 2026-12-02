import type { NormalizedField } from "../dsl/types.js";

/**
 * Faithful port of EmDash 1.6.0 `compareBlockFields` (schema/block-type-contract.ts).
 *
 * The server edits the ACTIVE block-type version in place whenever the new
 * fields are compatible with it (even when `breaking: true` is sent); only a
 * breaking difference appends a new retained version. Compatibility is therefore
 * what decides whether a declared version N+1 can exist on the server at all.
 *
 * Not compared by the server (so never a difference here): labels, field order,
 * widget, searchable/translatable/unique, and `defaultValue` (always compatible).
 */

type Compat = "compatible" | "breaking";
export type BlockFieldDifference = { path: string; change: string; compatibility: Compat };
export type BlockFieldComparison = { compatible: boolean; differences: BlockFieldDifference[] };

type Loose = Record<string, unknown>;
type CompareField = {
	slug: string;
	type: string;
	required?: boolean | undefined;
	defaultValue?: unknown;
	validation?: Loose;
	options?: Loose;
};

function canonicalize(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(canonicalize);
	if (!value || typeof value !== "object") return value;
	const result: Loose = {};
	for (const [key, entry] of Object.entries(value as Loose).sort(([a], [b]) =>
		a.localeCompare(b),
	)) {
		if (entry !== undefined) result[key] = canonicalize(entry);
	}
	return result;
}

function equal(a: unknown, b: unknown): boolean {
	return JSON.stringify(canonicalize(a)) === JSON.stringify(canonicalize(b));
}

function diff(out: BlockFieldDifference[], path: string, change: string, compat: Compat): void {
	out.push({ path, change, compatibility: compat });
}

function num(value: unknown): number | undefined {
	return typeof value === "number" ? value : undefined;
}

function strings(value: unknown): readonly string[] | undefined {
	return Array.isArray(value) ? (value as string[]) : undefined;
}

function compareLowerBound(
	out: BlockFieldDifference[],
	path: string,
	key: string,
	before: number | undefined,
	after: number | undefined,
): void {
	if (before === after) return;
	const compatible = after === undefined || (before !== undefined && after <= before);
	diff(out, `${path}.validation.${key}`, "changed", compatible ? "compatible" : "breaking");
}

function compareUpperBound(
	out: BlockFieldDifference[],
	path: string,
	key: string,
	before: number | undefined,
	after: number | undefined,
): void {
	if (before === after) return;
	const compatible = after === undefined || (before !== undefined && after >= before);
	diff(out, `${path}.validation.${key}`, "changed", compatible ? "compatible" : "breaking");
}

function compareSet(
	out: BlockFieldDifference[],
	path: string,
	before: readonly string[] | undefined,
	after: readonly string[] | undefined,
): void {
	if (equal(before, after)) return;
	if (after === undefined) {
		diff(out, path, "constraint removed", "compatible");
		return;
	}
	if (before === undefined) {
		diff(out, path, "constraint added", "breaking");
		return;
	}
	const afterSet = new Set(after);
	const removed = before.some((value) => !afterSet.has(value));
	diff(out, path, "allowed values changed", removed ? "breaking" : "compatible");
}

function repeaterFields(subFields: unknown): CompareField[] {
	if (!Array.isArray(subFields)) return [];
	return (subFields as Loose[]).map((field) => {
		const validation = field.validation as Loose | undefined;
		const options = field.options;
		const mime = Array.isArray(validation?.allowedMimeTypes)
			? validation?.allowedMimeTypes
			: undefined;
		return {
			slug: field.slug as string,
			type: field.type as string,
			required: field.required as boolean | undefined,
			...(options || validation
				? {
						validation: {
							...(options ? { options } : {}),
							...(mime ? { allowedMimeTypes: mime } : {}),
						},
					}
				: {}),
		};
	});
}

function compareValidation(
	out: BlockFieldDifference[],
	path: string,
	before: CompareField,
	after: CompareField,
): void {
	const b = before.validation;
	const a = after.validation;
	compareLowerBound(out, path, "min", num(b?.min), num(a?.min));
	compareUpperBound(out, path, "max", num(b?.max), num(a?.max));
	compareLowerBound(out, path, "minLength", num(b?.minLength), num(a?.minLength));
	compareUpperBound(out, path, "maxLength", num(b?.maxLength), num(a?.maxLength));
	compareLowerBound(out, path, "minItems", num(b?.minItems), num(a?.minItems));
	compareUpperBound(out, path, "maxItems", num(b?.maxItems), num(a?.maxItems));
	if (b?.pattern !== a?.pattern) {
		diff(
			out,
			`${path}.validation.pattern`,
			"changed",
			a?.pattern === undefined ? "compatible" : "breaking",
		);
	}
	compareSet(out, `${path}.validation.options`, strings(b?.options), strings(a?.options));
	compareSet(
		out,
		`${path}.validation.allowedMimeTypes`,
		strings(b?.allowedMimeTypes),
		strings(a?.allowedMimeTypes),
	);
	if (before.type === "repeater" && after.type === "repeater") {
		compareFields(
			out,
			`${path}.validation.subFields`,
			repeaterFields(b?.subFields),
			repeaterFields(a?.subFields),
		);
	}
}

function compareFields(
	out: BlockFieldDifference[],
	path: string,
	before: readonly CompareField[],
	after: readonly CompareField[],
): void {
	const beforeBySlug = new Map(before.map((f) => [f.slug, f]));
	const afterBySlug = new Map(after.map((f) => [f.slug, f]));
	for (const field of before) {
		if (!afterBySlug.has(field.slug)) {
			diff(out, `${path}.${field.slug}`, "field removed", "breaking");
		}
	}
	for (const field of after) {
		const previous = beforeBySlug.get(field.slug);
		const fieldPath = `${path}.${field.slug}`;
		if (!previous) {
			diff(out, fieldPath, "field added", field.required ? "breaking" : "compatible");
			continue;
		}
		if (previous.type !== field.type) {
			diff(out, `${fieldPath}.type`, "type changed", "breaking");
			continue;
		}
		if ((previous.required ?? false) !== (field.required ?? false)) {
			diff(
				out,
				`${fieldPath}.required`,
				"required changed",
				field.required ? "breaking" : "compatible",
			);
		}
		if (!equal(previous.defaultValue, field.defaultValue)) {
			diff(out, `${fieldPath}.defaultValue`, "default changed", "compatible");
		}
		compareValidation(out, fieldPath, previous, field);
		if ((previous.options?.darkVariant ?? false) !== (field.options?.darkVariant ?? false)) {
			diff(
				out,
				`${fieldPath}.options.darkVariant`,
				"dark variant changed",
				field.options?.darkVariant ? "compatible" : "breaking",
			);
		}
	}
}

/** Kit normalized null-absence → server `undefined`-absence. */
function toCompareField(field: NormalizedField): CompareField {
	return {
		slug: field.slug,
		type: field.type,
		required: field.required,
		...(field.defaultValue !== null ? { defaultValue: field.defaultValue } : {}),
		...(field.validation !== null ? { validation: field.validation as Loose } : {}),
		...(field.options !== null ? { options: field.options as Loose } : {}),
	};
}

export function compareBlockFieldVersions(
	before: readonly NormalizedField[],
	after: readonly NormalizedField[],
): BlockFieldComparison {
	const differences: BlockFieldDifference[] = [];
	compareFields(differences, "fields", before.map(toCompareField), after.map(toCompareField));
	return {
		compatible: differences.every((d) => d.compatibility === "compatible"),
		differences,
	};
}
