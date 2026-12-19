"""Static validation for the Crankup / Tools reminder imports.

Mirror of test_outbound_plan_seed.py / test_inbound_plan_seed.py: these
checks intentionally avoid the live API. Stage-duplicate inbound reminders
(Carrolton, Joshua, Blue Ridge - same job as an outbound record) are
deliberately NOT seeded, so one job keeps one record.
"""
import json
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]


def load_rows(filename):
    return json.loads((BACKEND / filename).read_text(encoding="utf-8"))


def test_crankup_outbound_seed_rows_and_keys():
    rows = load_rows("crankup_outbound_plan_seed.json")
    keys = [row["source_key"] for row in rows]

    assert len(rows) == 8
    assert len(keys) == len(set(keys))
    assert all(key.startswith("crankup-outbound-") for key in keys)
    assert all(row["equipment_type"] == "crankup" for row in rows)
    assert all(row["customer_name"] for row in rows)
    assert all(row["raw_text"] for row in rows)


def test_crankup_inbound_seed_excludes_stage_duplicates():
    rows = load_rows("crankup_inbound_plan_seed.json")
    keys = [row["source_key"] for row in rows]

    # 8 inbound reminders minus Carrolton / Joshua / Blue Ridge, which are
    # inbound stages of outbound records, not separate rentals.
    assert len(rows) == 5
    assert len(keys) == len(set(keys))
    assert all(key.startswith("crankup-inbound-") for key in keys)
    assert all(row["equipment_type"] == "crankup" for row in rows)
    assert all(row["raw_text"] for row in rows)


def test_tools_outbound_seed_keeps_truncation_explicit():
    rows = load_rows("tools_outbound_plan_seed.json")

    assert len(rows) == 1
    assert rows[0]["source_key"].startswith("tools-outbound-")
    assert rows[0]["equipment_type"] == "tools"
    assert rows[0]["scheduled_date"] is None
    assert not rows[0]["date_confirmed"]
    assert any("truncated" in req for req in rows[0]["requirements"])


def test_uncertain_crankup_values_remain_explicit():
    rows = load_rows("crankup_outbound_plan_seed.json") + load_rows(
        "crankup_inbound_plan_seed.json"
    )

    assert any(not row["date_confirmed"] for row in rows)
    assert any("tentative" in " ".join(row["requirements"]).lower() for row in rows)
    requirements = " ".join(
        requirement for row in rows for requirement in row["requirements"]
    ).lower()
    assert "towers" in requirements
    assert "x braces" in requirements
    assert "guard rail posts" in requirements
    assert "tie backs" in requirements
