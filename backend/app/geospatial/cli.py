"""Command line entry point for validating, fetching, and importing OSM datasets."""

import argparse
import hashlib
import json
import sys
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from alembic.config import Config
from alembic.script import ScriptDirectory
from alembic.script.revision import RangeNotAncestorError, RevisionError
from sqlalchemy import select, text

from app.db.session import SessionLocal
from app.geospatial.boundary import BoundaryValidationError, validate_boundary
from app.geospatial.database import ImportWriter, begin_job, finish_job, register_geographic_city
from app.geospatial.pipeline import OSMStream, extract_pbf
from app.models import City, GeospatialImportJob

IMPORT_SCHEMA_REVISION = "0005_import_category_counts"


def require_import_schema(session) -> None:
    try:
        current = session.execute(text("SELECT version_num FROM alembic_version")).scalar_one_or_none()
    except Exception as exc:
        raise RuntimeError("Could not verify Alembic state. Run `alembic upgrade head` before geospatial operations.") from exc
    try:
        config = Config(str(Path(__file__).resolve().parents[2] / "alembic.ini"))
        scripts = ScriptDirectory.from_config(config)
        if current is None:
            raise RevisionError("database has no current revision")
        list(scripts.iterate_revisions(current, IMPORT_SCHEMA_REVISION))
    except (RangeNotAncestorError, RevisionError, KeyError) as exc:
        raise RuntimeError(
            f"Geospatial imports require revision {IMPORT_SCHEMA_REVISION} or a descendant; current revision is {current!r}. "
            "Run `alembic upgrade head` first. No import records were changed."
        ) from exc


def _hash_file(path: Path, algorithm: str = "sha256") -> str:
    digest = hashlib.new(algorithm)
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def download_resumable(url: str, destination: Path, expected: str | None, algorithm: str) -> str:
    destination.parent.mkdir(parents=True, exist_ok=True)
    existing = destination.stat().st_size if destination.exists() else 0
    if existing and expected:
        current = _hash_file(destination, algorithm)
        if current.lower() == expected.lower():
            return current
    headers = {"Range": f"bytes={existing}-"} if existing else {}
    try:
        response = urlopen(Request(url, headers=headers), timeout=45)
    except HTTPError as exc:
        if existing and exc.code == 416:
            response = urlopen(Request(url), timeout=45)
        else:
            raise RuntimeError(f"Download failed with HTTP {exc.code}: {exc.reason}") from exc
    append = existing > 0 and response.status == 206
    if existing and not append:
        existing = 0
    mode = "ab" if append else "wb"
    downloaded = existing
    next_report = downloaded + 50 * 1024 * 1024
    with response, destination.open(mode) as output:
        while chunk := response.read(1024 * 1024):
            output.write(chunk)
            downloaded += len(chunk)
            if downloaded >= next_report:
                print(f"Downloaded {downloaded / (1024 * 1024):.0f} MiB", file=sys.stderr)
                next_report = downloaded + 50 * 1024 * 1024
    actual = _hash_file(destination, algorithm)
    if expected and actual.lower() != expected.lower():
        raise RuntimeError(f"Checksum mismatch for {destination.name}: expected {expected}, got {actual}")
    return actual


def command_import(args: argparse.Namespace) -> int:
    boundary = validate_boundary(args.boundary, args.manifest)
    if not args.pbf.is_file():
        raise RuntimeError(f"PBF does not exist: {args.pbf}")
    if not args.dry_run:
        with SessionLocal() as session:
            require_import_schema(session)
            target = session.scalar(select(City).where(City.slug == args.city_slug))
            if target is None:
                raise RuntimeError(f"City slug '{args.city_slug}' is not registered. Register the validated boundary first.")
    checksum = _hash_file(args.pbf)
    boundary_checksum = _hash_file(args.boundary)
    cache_key = hashlib.sha256(f"{checksum}:{boundary_checksum}:smart-v1".encode()).hexdigest()[:16]
    cached_extract = args.pbf.with_name(f"{args.pbf.stem}.{cache_key}.gcc.osm.pbf")
    extracted = extract_pbf(args.pbf, args.boundary, cached_extract)
    categories = None if args.category == "all" else {args.category}
    if args.dry_run:
        counts: dict[str, int] = {}
        failures: dict[str, int] = {}
        def report_dry_progress(counts):
            print(f"Scanned features: {sum(counts.values())}", file=sys.stderr)

        stream = OSMStream(boundary, lambda records: None, args.batch_size, categories, report_dry_progress)
        counts = dict(stream.process(extracted))
        failures = dict(stream.errors)
        print(json.dumps({"dry_run": True, "city_slug": args.city_slug, "counts_by_category": counts,
                          "invalid_or_unreadable": failures, "error_samples": stream.error_samples,
                          "database_writes": 0}, indent=2))
        return 0 if not failures else 2

    dataset = args.dataset or f"geofabrik-southern-zone-{checksum[:16]}"
    errors: list[dict[str, str]] = []
    with SessionLocal() as session:
        require_import_schema(session)
        city, job = begin_job(session, args.city_slug, dataset, args.source_url, checksum)
        writer = ImportWriter(session, city, job)
        try:
            def report_import_progress(counts):
                print(f"Committed features: {writer.imported}; by category: {dict(counts)}", file=sys.stderr)

            stream = OSMStream(boundary, writer.write_batch, args.batch_size, categories, report_import_progress)
            counts = dict(stream.process(extracted))
            errors.extend({"code": key, "message": f"{count} OSM geometry records could not be decoded or clipped."}
                          for key, count in stream.errors.items())
            errors.extend(stream.error_samples)
            job.records_read = sum(counts.values()) + sum(stream.errors.values())
            finish_job(session, job, success=not errors, errors=errors, category_counts=counts,
                       rejected=sum(stream.errors.values()))
            print(json.dumps({"city_slug": city.slug, "job_id": str(job.id), "status": job.status,
                              "counts_by_category": counts, "errors": errors}, indent=2))
            return 0 if not errors else 2
        except Exception as exc:
            session.rollback()
            errors.append({"code": type(exc).__name__, "message": str(exc)[:1000]})
            finish_job(session, job, success=False, errors=errors)
            raise


def command_register_city(args: argparse.Namespace) -> int:
    boundary = validate_boundary(args.boundary, args.manifest)
    with SessionLocal() as session:
        require_import_schema(session)
        city, created = register_geographic_city(
            session, args.city_slug, args.city_name, str(args.boundary), boundary
        )
        print(json.dumps({"city_id": str(city.id), "city_slug": city.slug, "city_name": city.name,
                          "created": created, "is_simulated": city.is_simulated}, indent=2))
    return 0


def command_status(args: argparse.Namespace) -> int:
    with SessionLocal() as session:
        require_import_schema(session)
        city = session.scalar(select(City).where(City.slug == args.city_slug))
        if city is None:
            raise RuntimeError(f"City slug '{args.city_slug}' is not registered.")
        jobs = session.scalars(
            select(GeospatialImportJob).where(GeospatialImportJob.city_id == city.id)
            .order_by(GeospatialImportJob.created_at.desc()).limit(args.limit)
        ).all()
        print(json.dumps([{
            "id": str(job.id), "source_dataset": job.source_dataset, "status": job.status,
            "validation_status": job.validation_status, "records_read": job.records_read,
            "records_imported": job.records_imported, "records_rejected": job.records_rejected,
            "category_counts": job.category_counts,
            "errors": job.validation_errors, "started_at": job.started_at.isoformat() if job.started_at else None,
            "finished_at": job.finished_at.isoformat() if job.finished_at else None,
        } for job in jobs], indent=2))
    return 0


def parser() -> argparse.ArgumentParser:
    root = argparse.ArgumentParser(prog="urbantwin-geodata", description="City-scoped OSM import tools")
    commands = root.add_subparsers(dest="command", required=True)
    boundary = commands.add_parser("boundary", help="Validate source polygon and provenance manifest")
    boundary.add_argument("--geojson", type=Path, required=True)
    boundary.add_argument("--manifest", type=Path, required=True)
    boundary.set_defaults(func=lambda args: (validate_boundary(args.geojson, args.manifest), print("Boundary validated"), 0)[2])

    download = commands.add_parser("download", help="Resume or verify a regional PBF download")
    download.add_argument("--url", required=True)
    download.add_argument("--output", type=Path, required=True)
    download.add_argument("--checksum", required=True, help="Expected checksum from source provider")
    download.add_argument("--algorithm", choices=["sha256", "md5"], default="sha256")
    download.set_defaults(func=lambda args: (print(download_resumable(args.url, args.output, args.checksum, args.algorithm)), 0)[1])

    register = commands.add_parser("register-city", help="Register a city from its approved geographic boundary")
    register.add_argument("--city-slug", required=True)
    register.add_argument("--city-name", required=True)
    register.add_argument("--boundary", type=Path, required=True)
    register.add_argument("--manifest", type=Path, required=True)
    register.set_defaults(func=command_register_city)

    imp = commands.add_parser("import", help="Dry-run or import a city-filtered PBF")
    imp.add_argument("--city-slug", required=True, help="Registered target city; never inferred from Nexora")
    imp.add_argument("--boundary", type=Path, required=True)
    imp.add_argument("--manifest", type=Path, required=True)
    imp.add_argument("--pbf", type=Path, required=True)
    imp.add_argument("--source-url", default="https://download.geofabrik.de/asia/india/southern-zone-latest.osm.pbf")
    imp.add_argument("--dataset", help="Stable source snapshot name; defaults to checksum-based id")
    imp.add_argument("--category", choices=["all", "road", "building", "green_space", "waterway", "water_body", "public_facility", "boundary"], default="all")
    imp.add_argument("--batch-size", type=int, choices=range(100, 5001), default=500)
    imp.add_argument("--dry-run", action="store_true", help="Stream and count features without database writes")
    imp.set_defaults(func=command_import)

    status = commands.add_parser("status", help="Show import history and counts for one city")
    status.add_argument("--city-slug", required=True)
    status.add_argument("--limit", type=int, default=20)
    status.set_defaults(func=command_status)
    return root


def main() -> int:
    args = parser().parse_args()
    try:
        return args.func(args)
    except (BoundaryValidationError, RuntimeError, ValueError, OSError) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
