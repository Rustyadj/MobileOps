# Reminders sync

Automatic update of planning records from the operator's Apple Reminders
lists (Bracing Outbound/Inbound, Crankup Outbound/Inbound, Tools Out).
Muse pulls the lists on a schedule, reconciles them (one record per job —
inbound stage reminders do not double-count the outbound record), and
posts the result here. Seed files remain a one-time bootstrap; this
endpoint is what keeps records current afterwards, because seeding never
overwrites an existing `source_key`.

## Endpoint

`POST /api/sync/reminders`

Auth: `Authorization: Bearer <REMINDERS_SYNC_TOKEN>`. The token is read
from the `REMINDERS_SYNC_TOKEN` env var per request. Unset/blank disables
the endpoint with `503` (fail closed); a wrong token gets `401`. This is
separate from user JWTs — the caller is an automated sync, not a crew
account. Never put the token in the repo or in chat; set it on the VPS
and hand it to Muse through a secure route.

### VPS setup

```bash
# in .env.production on the VPS
REMINDERS_SYNC_TOKEN=$(openssl rand -hex 32)
docker compose --env-file .env.production -f docker-compose.production.yml up -d api
```

Rotate by changing the value and recreating the api container; the old
token stops working immediately.

## Payload

```json
{
  "complete_snapshot": true,
  "records": [
    {
      "source_key": "bracing-outbound-2026-08-31-edison-es",
      "direction": "outbound",
      "equipment_type": "bracing",
      "status": "needs_confirmation",
      "scheduled_date": "2026-09-16T12:00:00Z",
      "source_date_text": "9.16.26?",
      "date_confirmed": false,
      "customer_name": "Edison ES",
      "job_site": "Gainesville",
      "driver_name": "",
      "requirements": ["38 × 16 ft stiffbacks", "258 × turnbuckles"],
      "status_note": "",
      "notes": "",
      "raw_text": "9.16.26? / Edison ES / ..."
    }
  ]
}
```

- `source_key` is the identity. It must match the seed-file keys for
  existing jobs or the sync will create a duplicate record.
- `direction`: `outbound` | `inbound`. An outbound record with
  `status: "active_rental"` is stored on the inbound board, same as
  seeding.
- `equipment_type`: `bracing` | `crankup` | `tools`.
- `status`: `scheduled` | `active_rental` | `ready_for_pickup` |
  `needs_confirmation`.
- `date_confirmed: false` preserves a `?` date from the reminder. The
  sync never upgrades an unconfirmed date or invents a missing value.
- Only fields present in a record are applied on update. Omit a field
  the sync doesn't know; sending `""`/`[]` explicitly clears it.
- Operator-owned fields (`lines`, `rental_id`, `booking_id`,
  truck/trailer/crew, `rental_completed`) are not accepted and never
  touched. Synced records are `planning_only` — no inventory movement.
- `complete_snapshot: true` means `records` is the full current reminder
  state and enables missing-record reporting. Leave it `false` for
  partial syncs.

## Response

Per-record summary; one bad record never fails the batch:

```json
{
  "created": ["source_key", "..."],
  "updated": [{"source_key": "...", "changed_fields": ["status", "scheduled_date"]}],
  "unchanged": ["source_key"],
  "missing": [{"source_key": "...", "customer_name": "...", "status": "...",
               "reason": "in app but not in reminders snapshot; verify before closing"}],
  "flagged": [{"source_key": "...", "reason": "..."}],
  "counts": {"created": 0, "updated": 0, "unchanged": 0, "missing": 0, "flagged": 0}
}
```

Flagged instead of applied: empty/duplicate `source_key`, invalid
direction/equipment_type/status, a key matching a non-planning
(inventory-backed) dispatch, or a terminal (completed/cancelled) record.

## Idempotency and missing-record policy

Re-posting the same payload is a no-op: every record reports
`unchanged` and nothing is rewritten. Records in the app but absent
from a complete snapshot are reported under `missing` and left exactly
as they are — never deleted or closed by the sync. A reminder
disappearing can mean the job finished or the reminder was deleted by
mistake; closing stays an operator decision in the app.

## Caller (Muse cron)

Muse's scheduled job pulls the five rental lists from the paired iPad,
reconciles stage duplicates and `?` dates the same way the seed import
did, then posts with `reminders_sync_client.py` (kept outside this repo,
token from its own env/file). It reports created/updated/missing/flagged
back to the operator and never closes a missing record on its own.
