# Agent instructions

Before editing this plugin, read `skills/creating-plugins/SKILL.md` completely. Codex discovers the same directory through `.agents/skills`; Claude discovers it through `.claude/skills` and reads these instructions through `.claude/CLAUDE.md`.
Keep `emdash-plugin.jsonc` aligned with the runtime implementation, declare every capability and host the plugin uses, and run the generated validation, typecheck, test, and build scripts after changes.

`trusted.mjs` / `trusted.d.mts` (repo-hand-written, outside `dist/`) expose the in-process descriptor `schemaKitPlugin()`. It must stay a thin copy of the generated `dist/index.mjs` descriptor: never add routes, storage, or logic there; change `src/plugin.ts` and `emdash-plugin.jsonc` so the sandboxed and trusted modes stay identical (`tests/trusted.test.ts` guards this).
