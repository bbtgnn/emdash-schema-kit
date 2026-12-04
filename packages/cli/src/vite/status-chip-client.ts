/// <reference lib="dom" />

import {
	reduceStatusChipState,
	SCHEMA_KIT_STATUS_EVENT,
	type StatusChipState,
} from "./status-chip.js";
import type { SchemaKitStatusEvent } from "./wip-dev-loop.js";

const HOST_ATTR = "data-emdash-schema-kit-status";

type HotApi = {
	on: (event: string, cb: (data: SchemaKitStatusEvent) => void) => void;
};

function getHot(): HotApi | undefined {
	const meta = import.meta as ImportMeta & { hot?: HotApi };
	return meta.hot;
}

function ensureChip(): { generateEl: HTMLElement; migrateEl: HTMLElement } {
	const existing = document.querySelector(`[${HOST_ATTR}]`);
	if (existing?.shadowRoot) {
		const generateEl = existing.shadowRoot.querySelector("[data-phase=generate]");
		const migrateEl = existing.shadowRoot.querySelector("[data-phase=migrate]");
		if (generateEl instanceof HTMLElement && migrateEl instanceof HTMLElement) {
			return { generateEl, migrateEl };
		}
	}

	const host = document.createElement("div");
	host.setAttribute(HOST_ATTR, "");
	Object.assign(host.style, {
		position: "fixed",
		right: "12px",
		bottom: "12px",
		zIndex: "2147483646",
		pointerEvents: "none",
	});

	const root = host.attachShadow({ mode: "open" });
	const style = document.createElement("style");
	style.textContent = `
		:host { all: initial; }
		.panel {
			font: 12px/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
			color: #e8e8e8;
			background: rgba(20, 22, 28, 0.92);
			border: 1px solid rgba(255, 255, 255, 0.12);
			border-radius: 6px;
			padding: 8px 10px;
			min-width: 16rem;
			max-width: min(28rem, calc(100vw - 24px));
			box-shadow: 0 4px 16px rgba(0, 0, 0, 0.35);
		}
		.title { opacity: 0.7; margin-bottom: 4px; }
		.line { white-space: pre-wrap; word-break: break-word; }
	`;
	const panel = document.createElement("div");
	panel.className = "panel";
	panel.innerHTML = `
		<div class="title">schema-kit</div>
		<div class="line" data-phase="generate">generate: —</div>
		<div class="line" data-phase="migrate">migrate: —</div>
	`;
	root.append(style, panel);
	document.documentElement.append(host);

	const generateEl = panel.querySelector("[data-phase=generate]");
	const migrateEl = panel.querySelector("[data-phase=migrate]");
	if (!(generateEl instanceof HTMLElement) || !(migrateEl instanceof HTMLElement)) {
		throw new Error("schema-kit status chip failed to mount");
	}
	return { generateEl, migrateEl };
}

function render(state: StatusChipState, els: { generateEl: HTMLElement; migrateEl: HTMLElement }) {
	els.generateEl.textContent = state.generate;
	els.migrateEl.textContent = state.migrate;
}

const els = ensureChip();
let state: StatusChipState = { generate: "generate: —", migrate: "migrate: —" };
render(state, els);

const hot = getHot();
hot?.on(SCHEMA_KIT_STATUS_EVENT, (event) => {
	state = reduceStatusChipState(state, event);
	render(state, els);
});
