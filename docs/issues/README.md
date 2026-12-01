# Local issue tracker

Markdown issues under this folder. No GitHub Issues for MVP coordination.

## States

`open` → `planning` → `implementing` → `reviewing` → `fixing` → `done` | `blocked`

Update the issue file’s frontmatter `status` and append a short log line when state changes.

After implementers finish, the tier-2 coordinator **must** spawn a final code reviewer, then a fixer, before marking `done`.

## File layout

| Path | Role |
|------|------|
| `M0-….md` … `M7-….md` | One issue per MVP milestone |
| `backlog.md` | Ordered nice-to-haves after MVP |
| `../plans/M<n>-plan.md` | Planner output for that issue |
| `../roadmap.md` | Sequence + protocol |

## Agent rules

- Keep each planner/implementer task under **~150k context**: point at locked docs; do not paste them wholesale.
- Read `docs/decisions.md` + the issue’s acceptance criteria before planning.
- Tier-2 coordinator owns the issue end-to-end; parent only advances to the next milestone when the issue is `done`.
