from uuid import uuid4

import pytest
from fastapi import HTTPException

from app.api.routes.geospatial import get_viewport_features


@pytest.mark.parametrize("bbox", ["bad", "80,13,79,14", "181,13,182,14", "80,-91,81,-90"])
def test_viewport_query_rejects_invalid_wgs84_bbox_before_database_access(bbox: str) -> None:
    with pytest.raises(HTTPException) as error:
        get_viewport_features(uuid4(), None, bbox)
    assert error.value.status_code == 422


def test_viewport_feature_types_are_validated() -> None:
    class Session:
        def execute(self, *_args, **_kwargs):
            raise AssertionError("Unsupported filters must be rejected before querying features")

    with pytest.raises(HTTPException, match="Unsupported geographic feature type"):
        get_viewport_features(uuid4(), Session(), "80,13,81,14", feature_types=["traffic-light"])


@pytest.mark.parametrize(
    ("boundary", "count", "latest", "validation", "expected"),
    [
        (False, 0, "unavailable", "pending", "unavailable"),
        (True, 0, "succeeded", "valid", "boundary_only"),
        (True, 5, "partial", "partial", "partial"),
        (True, 5, "succeeded", "invalid", "partial"),
        (True, 5, "succeeded", "valid", "available"),
    ],
)
def test_geospatial_status_reports_boundary_import_and_feature_state(boundary, count, latest, validation, expected):
    from app.api.routes.geospatial import get_geospatial_status

    class Result:
        def __init__(self, mapping=None, scalar=None, rows=None):
            self.mapping, self.scalar, self.rows = mapping, scalar, rows

        def mappings(self):
            return self

        def one(self):
            return self.mapping

        def all(self):
            return self.rows or []

        def scalar_one_or_none(self):
            return self.scalar

    class Session:
        def execute(self, statement, _params):
            sql = str(statement)
            if "AS boundary_available" in sql:
                return Result(mapping={"boundary_available": boundary, "feature_count": count,
                                      "category_counts": {"road": count} if count else {}})
            if "FROM cities" in sql:
                return Result(scalar=1)
            if "FROM geospatial_import_jobs" in sql:
                jobs = [{
                    "id": uuid4(), "source_dataset": "fixture", "source_url": None,
                    "source_version": "v1", "snapshot_timestamp": None,
                    "license_name": "ODbL", "attribution": "fixture attribution",
                    "status": latest, "validation_status": validation, "records_read": count,
                    "records_imported": count, "records_rejected": 1 if latest == "partial" else 0,
                    "category_counts": {"road": count}, "validation_errors": [],
                    "created_at": None, "finished_at": None,
                }]
                return Result(rows=jobs)
            raise AssertionError("Unexpected SQL")

    result = get_geospatial_status(uuid4(), Session())
    assert result["data_status"] == expected
    assert result["coverage_completeness"] == "unknown"
    assert result["boundary_available"] is boundary
    assert result["feature_count"] == count
    assert result["import_jobs"][0]["attribution"] == "fixture attribution"
