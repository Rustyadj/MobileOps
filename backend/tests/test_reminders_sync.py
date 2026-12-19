"""Static validation for the reminders sync endpoint.

Mirror of test_outbound_plan_seed.py style: these checks intentionally
avoid importing server.py (which needs Mongo/env at import time) and the
live API. They pin the contract in docs/reminders-sync.md so a refactor
can't silently drop the auth gate, the upsert-by-source_key behavior, or
the never-delete missing-record policy. Behavioral coverage against a
test Mongo still needs to run before deploy.
"""
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
SERVER = (BACKEND / "server.py").read_text(encoding="utf-8")


def test_sync_endpoint_route_and_auth_gate():
    assert '@api.post("/sync/reminders")' in SERVER
    # Fail closed: unset token disables the endpoint, wrong token is 401,
    # comparison is constant-time, token comes from env only.
    assert 'os.environ.get("REMINDERS_SYNC_TOKEN"' in SERVER
    assert "Reminders sync is not configured" in SERVER
    assert "secrets.compare_digest" in SERVER
    assert "require_reminders_sync_token(request)" in SERVER


def test_sync_upserts_by_source_key_and_updates_in_place():
    assert 'db.dispatches.find_one({"source_key": key}' in SERVER
    assert 'db.dispatches.update_one({"source_key": key}, {"$set": changes})' in SERVER
    # Only payload-provided fields are applied; absent fields never blank.
    assert "record.model_fields_set" in SERVER
    # Created records are planning-only, like seed_dispatch_plans imports.
    assert 'created_by="Reminders sync"' in SERVER


def test_sync_never_deletes_or_closes_missing_records():
    # Missing reporting is gated on a complete snapshot and is report-only:
    # the endpoint body must contain no delete/close of dispatches.
    start = SERVER.index('@api.post("/sync/reminders")')
    end = SERVER.index('@api.patch("/dispatches/{d_id}/assign"')
    body = SERVER[start:end]
    assert "complete_snapshot" in body
    assert "verify before closing" in body
    assert "delete_one" not in body
    assert "delete_many" not in body


def test_sync_preserves_uncertainty_and_flags_bad_records():
    # "?" dates stay unconfirmed; invalid records are flagged per-record
    # instead of failing the whole sync or being guessed at.
    assert "date_confirmed: bool = True" in SERVER
    assert "unsupported planning status" in SERVER
    assert "duplicate source_key in payload" in SERVER
    assert "matches a non-planning dispatch; left untouched" in SERVER
    for bucket in ('"created"', '"updated"', '"unchanged"', '"missing"', '"flagged"'):
        assert bucket in SERVER


def test_sync_token_wired_through_deploy_config():
    root = BACKEND.parent
    compose = (root / "docker-compose.production.yml").read_text(encoding="utf-8")
    example = (root / ".env.production.example").read_text(encoding="utf-8")
    # Blank default keeps the endpoint disabled until the operator opts in.
    assert "REMINDERS_SYNC_TOKEN: ${REMINDERS_SYNC_TOKEN:-}" in compose
    assert "REMINDERS_SYNC_TOKEN=" in example
