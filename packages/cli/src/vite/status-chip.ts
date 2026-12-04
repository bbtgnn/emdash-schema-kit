import { SCHEMA_KIT_STATUS_EVENT, type SchemaKitStatusEvent } from "./wip-dev-loop.js";

export { SCHEMA_KIT_STATUS_EVENT };

export type StatusChipState = {
	generate: string;
	migrate: string;
};

export function formatStatusChip(event: SchemaKitStatusEvent): string {
	const detail =
		event.migrationId ??
		event.reason ??
		(event.appliedMigrationIds?.length ? event.appliedMigrationIds.join(", ") : undefined);
	return detail ? `${event.phase}: ${event.status} (${detail})` : `${event.phase}: ${event.status}`;
}

export function reduceStatusChipState(
	prev: StatusChipState,
	event: SchemaKitStatusEvent,
): StatusChipState {
	const line = formatStatusChip(event);
	if (event.phase === "generate") {
		return { generate: line, migrate: prev.migrate };
	}
	return { generate: prev.generate, migrate: line };
}
