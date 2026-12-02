# Feature request: Idempotency-Key on content & schema mutate routes

**Audience:** EmDash maintainers / API owners  
**Kit context:** flag-gated seam documented in [`docs/backfills-playbook.md`](../backfills-playbook.md) (Idempotency keys / B3).  
**EmDash pin:** 1.6.0 OpenAPI (`openapi/openapi.json`)

## Current state

EmDash **1.6.0** documents optional `Idempotency-Key` only for:

- `POST /_emdash/api/admin/transfer/imports` (`createTransferImport`)
- `POST /_emdash/api/admin/transfer/exports` (`createTransferExport`)

Content update/publish/lifecycle and schema collection/field/block-type mutate routes do **not** document the header. schema-kit therefore keeps a **flag-gated client seam** (`EMDASH_SCHEMA_KIT_IDEMPOTENCY` / `idempotencyKeys`) **default OFF** and does not send the header on migrate/backfill writes until OpenAPI lists support.

## Ask

Document optional `Idempotency-Key` on:

| Method | Path |
|--------|------|
| `PUT` | `/_emdash/api/content/{collection}/{id}` |
| `POST` | `/_emdash/api/content/{collection}/{id}/publish` |
| `POST` / `PUT` / `DELETE` | Schema mutate routes used by migrate (collections, fields, block-types, reorder, activate version) |

## Desired semantics (Stripe-like, aligned with transfer)

1. First request with key **K** stores request fingerprint + result.
2. Replay with same **K** + same fingerprint returns the original success envelope (no double-apply).
3. Same **K** + different fingerprint → `409` with a dedicated code (e.g. `IDEMPOTENCY_CONFLICT`, or a content/schema-specific cousin of `TRANSFER_IDEMPOTENCY_CONFLICT`).
4. Keys are opaque strings; document max length and TTL.
5. Orthogonal to `_rev`: missing/stale `_rev` still conflicts as today; idempotency covers **transport retry**, not lost-update detection.

## Kit usage note

Once OpenAPI documents support, schema-kit will send stable keys derived from migration/backfill identity:

```text
skv1:{migrationId}:{stepIndex}:{op}:{entryId ?? "-"}:{locale ?? "-"}
```

Until then the client seam stays behind `EMDASH_SCHEMA_KIT_IDEMPOTENCY` / `idempotencyKeys` (experimental / unsupported against 1.6.0).
