/// <reference lib="dom" />

import type { ApprovedImpactInput } from "../generate/confirm-destructive.js";
import {
	type DecisionPanelModel,
	type DecisionPanelRename,
	decisionAnswersToPayload,
	pendingToDecisionPanel,
} from "./decision-panel.js";
import { SCHEMA_KIT_ANSWER_EVENT } from "./overlay-answers.js";
import {
	reduceStatusChipState,
	SCHEMA_KIT_STATUS_EVENT,
	type StatusChipState,
} from "./status-chip.js";
import type { SchemaKitStatusEvent } from "./wip-dev-loop.js";

const HOST_ATTR = "data-emdash-schema-kit-status";

type HotApi = {
	on: (event: string, cb: (data: SchemaKitStatusEvent) => void) => void;
	send: (event: string, data: unknown) => void;
};

type ChipEls = {
	host: HTMLElement;
	generateEl: HTMLElement;
	migrateEl: HTMLElement;
	decisionEl: HTMLElement;
};

function getHot(): HotApi | undefined {
	const meta = import.meta as ImportMeta & { hot?: HotApi };
	return meta.hot;
}

function ensureChip(): ChipEls {
	const existing = document.querySelector(`[${HOST_ATTR}]`);
	if (existing instanceof HTMLElement && existing.shadowRoot) {
		const generateEl = existing.shadowRoot.querySelector("[data-phase=generate]");
		const migrateEl = existing.shadowRoot.querySelector("[data-phase=migrate]");
		const decisionEl = existing.shadowRoot.querySelector("[data-decision]");
		if (
			generateEl instanceof HTMLElement &&
			migrateEl instanceof HTMLElement &&
			decisionEl instanceof HTMLElement
		) {
			return { host: existing, generateEl, migrateEl, decisionEl };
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
		.decision { margin-top: 8px; display: none; border-top: 1px solid rgba(255,255,255,0.1); padding-top: 8px; }
		.decision[data-open] { display: block; }
		.section { margin-bottom: 8px; }
		.section-title { opacity: 0.7; margin-bottom: 4px; }
		.row { display: flex; align-items: center; gap: 6px; margin: 4px 0; flex-wrap: wrap; }
		label { display: flex; align-items: center; gap: 6px; cursor: pointer; }
		input[type="number"] {
			width: 4.5rem;
			font: inherit;
			color: inherit;
			background: rgba(0,0,0,0.35);
			border: 1px solid rgba(255,255,255,0.18);
			border-radius: 3px;
			padding: 2px 4px;
		}
		button {
			font: inherit;
			cursor: pointer;
			color: #111;
			background: #e8e8e8;
			border: none;
			border-radius: 3px;
			padding: 4px 8px;
			margin-top: 4px;
		}
		button:hover { background: #fff; }
	`;
	const panel = document.createElement("div");
	panel.className = "panel";
	panel.innerHTML = `
		<div class="title">schema-kit</div>
		<div class="line" data-phase="generate">generate: —</div>
		<div class="line" data-phase="migrate">migrate: —</div>
		<div class="decision" data-decision></div>
	`;
	root.append(style, panel);
	document.documentElement.append(host);

	const generateEl = panel.querySelector("[data-phase=generate]");
	const migrateEl = panel.querySelector("[data-phase=migrate]");
	const decisionEl = panel.querySelector("[data-decision]");
	if (
		!(generateEl instanceof HTMLElement) ||
		!(migrateEl instanceof HTMLElement) ||
		!(decisionEl instanceof HTMLElement)
	) {
		throw new Error("schema-kit status chip failed to mount");
	}
	return { host, generateEl, migrateEl, decisionEl };
}

function renameLabel(rename: DecisionPanelRename): string {
	if (rename.kind === "field") {
		return `${rename.collectionSlug}.${rename.from} → ${rename.to}`;
	}
	return `${rename.from} → ${rename.to} (collection)`;
}

function destructiveLabel(target: ApprovedImpactInput): string {
	if (target.op === "deleteField") {
		return `delete field ${target.collection}.${target.field}`;
	}
	if (target.op === "deleteMenu") {
		return `delete menu ${target.menu}`;
	}
	return `delete collection ${target.collection}`;
}

function renderDecisionForm(decisionEl: HTMLElement, model: DecisionPanelModel | null): void {
	decisionEl.replaceChildren();
	if (model === null) {
		decisionEl.removeAttribute("data-open");
		return;
	}
	decisionEl.setAttribute("data-open", "");

	const form = document.createElement("form");
	form.setAttribute("data-decision-form", "");

	if (model.renames.length > 0) {
		const section = document.createElement("div");
		section.className = "section";
		const title = document.createElement("div");
		title.className = "section-title";
		title.textContent = "Accept renames";
		section.append(title);
		for (const rename of model.renames) {
			const row = document.createElement("div");
			row.className = "row";
			const label = document.createElement("label");
			const checkbox = document.createElement("input");
			checkbox.type = "checkbox";
			checkbox.checked = true;
			checkbox.dataset.kind = rename.kind;
			checkbox.dataset.hintKey = rename.hintKey;
			checkbox.dataset.to = rename.to;
			checkbox.setAttribute("data-rename", "");
			const text = document.createElement("span");
			text.textContent = renameLabel(rename);
			label.append(checkbox, text);
			row.append(label);
			section.append(row);
		}
		form.append(section);
	}

	if (model.destructive.length > 0) {
		const section = document.createElement("div");
		section.className = "section";
		const title = document.createElement("div");
		title.className = "section-title";
		title.textContent = "Confirm destructive deletes";
		section.append(title);
		for (const [index, target] of model.destructive.entries()) {
			const row = document.createElement("div");
			row.className = "row";
			const label = document.createElement("span");
			label.textContent = `${destructiveLabel(target)}; max non-empty`;
			const input = document.createElement("input");
			input.type = "number";
			input.min = "0";
			input.step = "1";
			input.value = String(target.maxNonEmptyValues);
			input.dataset.index = String(index);
			input.setAttribute("data-max-non-empty", "");
			row.append(label, input);
			section.append(row);
		}
		form.append(section);
	}

	const submit = document.createElement("button");
	submit.type = "submit";
	submit.textContent = "Submit answers";
	form.append(submit);
	decisionEl.append(form);
}

function collectAnswers(
	form: HTMLFormElement,
	model: DecisionPanelModel,
): ReturnType<typeof decisionAnswersToPayload> {
	const acceptedRenames = Array.from(
		form.querySelectorAll<HTMLInputElement>("input[data-rename]:checked"),
	).map((el) => ({
		kind: el.dataset.kind as "field" | "collection",
		hintKey: el.dataset.hintKey ?? "",
		to: el.dataset.to ?? "",
	}));

	const maxInputs = Array.from(
		form.querySelectorAll<HTMLInputElement>("input[data-max-non-empty]"),
	);
	const destructive = model.destructive.map((target, index) => {
		const raw = maxInputs.find((el) => el.dataset.index === String(index))?.value ?? "0";
		const parsed = Number.parseInt(raw, 10);
		return {
			...target,
			maxNonEmptyValues: Number.isFinite(parsed) && parsed >= 0 ? parsed : 0,
		};
	});

	return decisionAnswersToPayload({
		...(acceptedRenames.length > 0 ? { acceptedRenames } : {}),
		...(destructive.length > 0 ? { destructive } : {}),
	});
}

function render(state: StatusChipState, els: ChipEls, model: DecisionPanelModel | null): void {
	els.generateEl.textContent = state.generate;
	els.migrateEl.textContent = state.migrate;
	els.host.style.pointerEvents = state.interactive ? "auto" : "none";
	renderDecisionForm(els.decisionEl, model);
}

const els = ensureChip();
let state: StatusChipState = {
	generate: "generate: —",
	migrate: "migrate: —",
	interactive: false,
};
let panelModel: DecisionPanelModel | null = null;
render(state, els, panelModel);

const hot = getHot();

els.decisionEl.addEventListener("submit", (event) => {
	event.preventDefault();
	if (!(event.target instanceof HTMLFormElement) || panelModel === null) return;
	const payload = collectAnswers(event.target, panelModel);
	hot?.send(SCHEMA_KIT_ANSWER_EVENT, payload);
});

hot?.on(SCHEMA_KIT_STATUS_EVENT, (event) => {
	state = reduceStatusChipState(state, event);
	panelModel = pendingToDecisionPanel(state.pending);
	render(state, els, panelModel);
});
