from __future__ import annotations

import argparse
import json
import shutil
import sqlite3
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any


@dataclass(frozen=True)
class TableSpec:
    name: str
    key_columns: tuple[str, ...]
    foreign_keys: dict[str, str]
    always_insert: bool = False


TABLE_SPECS: tuple[TableSpec, ...] = (
    TableSpec(name="programme", key_columns=("code",), foreign_keys={}),
    TableSpec(
        name="annee_universitaire",
        key_columns=("annee", "date_debut", "date_fin"),
        foreign_keys={},
    ),
    TableSpec(name="etudiant", key_columns=("matricule",), foreign_keys={}),
    TableSpec(
        name="formation",
        key_columns=("programme_id", "annee_univ_id"),
        foreign_keys={"programme_id": "programme", "annee_univ_id": "annee_universitaire"},
    ),
    TableSpec(
        name="groupe",
        key_columns=("code", "formation_id"),
        foreign_keys={"formation_id": "formation"},
    ),
    TableSpec(
        name="periode_programme",
        key_columns=("libelle", "programme_id"),
        foreign_keys={"programme_id": "programme"},
    ),
    TableSpec(
        name="matiere",
        key_columns=("code", "title", "coefficient"),
        foreign_keys={},
    ),
    TableSpec(
        name="module",
        key_columns=("matiere_id", "periode_id"),
        foreign_keys={"matiere_id": "matiere", "periode_id": "periode_programme"},
    ),
    TableSpec(
        name="inscription",
        key_columns=("etudiant_id", "formation_id"),
        foreign_keys={"etudiant_id": "etudiant", "formation_id": "formation", "groupe_id": "groupe"},
    ),
    TableSpec(
        name="inscription_periode",
        key_columns=("inscription_id", "periodepgm_id"),
        foreign_keys={"inscription_id": "inscription", "periodepgm_id": "periode_programme", "groupe_id": "groupe"},
    ),
    TableSpec(
        name="resultat",
        key_columns=("inscriptionPer_id", "module_id"),
        foreign_keys={"inscriptionPer_id": "inscription_periode", "module_id": "module"},
    ),
    TableSpec(
        name="variation_nom",
        key_columns=("etudiant_id", "variation"),
        foreign_keys={"etudiant_id": "etudiant"},
    ),
    TableSpec(
        name="recherche_name_log",
        key_columns=(
            "etudiant_id",
            "terme_recherche",
            "terme_normalise",
            "type_recherche",
            "resultats_trouves",
            "correction_utilisateur",
            "date_recherche",
        ),
        foreign_keys={"etudiant_id": "etudiant"},
    ),
)


def _normalize_text(value: str | None) -> str:
    if not value:
        return ""
    return " ".join(str(value).split()).strip().lower()


def _parse_dt(value: Any) -> datetime:
    text = str(value or "").strip()
    if not text:
        return datetime.min
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        return datetime.fromisoformat(text)
    except ValueError:
        return datetime.min


def _connect(path: Path, read_only: bool = False) -> sqlite3.Connection:
    if read_only:
        conn = sqlite3.connect(f"file:{path.as_posix()}?mode=ro", uri=True)
    else:
        conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def _table_columns(conn: sqlite3.Connection, table_name: str) -> list[str]:
    rows = conn.execute(f"PRAGMA table_info('{table_name}')").fetchall()
    return [str(row["name"]) for row in rows]


def _ensure_annee_universitaire_triplet_uniqueness(conn: sqlite3.Connection) -> None:
    index_rows = conn.execute("PRAGMA index_list('annee_universitaire')").fetchall()
    unique_indexes: list[list[str]] = []
    for row in index_rows:
        if int(row["unique"] or 0) != 1:
            continue
        index_name = str(row["name"] or "")
        index_info = conn.execute(f"PRAGMA index_info('{index_name}')").fetchall()
        unique_indexes.append([str(item["name"] or "") for item in index_info])

    has_triplet_unique = any(cols == ["annee", "date_debut", "date_fin"] for cols in unique_indexes)
    has_single_unique_annee = any(cols == ["annee"] for cols in unique_indexes)
    if has_triplet_unique and not has_single_unique_annee:
        return

    conn.execute("PRAGMA foreign_keys=OFF")
    conn.execute("DROP TABLE IF EXISTS annee_universitaire_new")
    conn.execute(
        """
        CREATE TABLE annee_universitaire_new (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            annee VARCHAR NOT NULL,
            date_debut DATE NOT NULL,
            date_fin DATE NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            CONSTRAINT ck_annee_dates CHECK (date_fin > date_debut)
        )
        """
    )
    conn.execute(
        """
        INSERT INTO annee_universitaire_new (id, annee, date_debut, date_fin, created_at, updated_at)
        SELECT id, annee, date_debut, date_fin, created_at, updated_at
        FROM annee_universitaire
        """
    )
    conn.execute("DROP TABLE annee_universitaire")
    conn.execute("ALTER TABLE annee_universitaire_new RENAME TO annee_universitaire")
    conn.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS ux_annee_universitaire_label_dates ON annee_universitaire(annee, date_debut, date_fin)"
    )
    conn.execute("PRAGMA foreign_keys=ON")


def _build_lookup_query(table_name: str, key_columns: tuple[str, ...], key_values: tuple[Any, ...]) -> tuple[str, list[Any]]:
    clauses: list[str] = []
    params: list[Any] = []
    for column, value in zip(key_columns, key_values):
        if value is None:
            clauses.append(f"{column} IS NULL")
        else:
            clauses.append(f"{column} = ?")
            params.append(value)
    where_sql = " AND ".join(clauses) if clauses else "1=1"
    return f"SELECT * FROM {table_name} WHERE {where_sql} LIMIT 1", params


def _insert_row(conn: sqlite3.Connection, table_name: str, row: dict[str, Any]) -> int:
    columns = [column for column in row.keys() if column != "id"]
    values = [row[column] for column in columns]
    placeholders = ", ".join(["?"] * len(columns))
    column_sql = ", ".join(columns)
    conn.execute(
        f"INSERT INTO {table_name} ({column_sql}) VALUES ({placeholders})",
        values,
    )
    created_id = conn.execute("SELECT last_insert_rowid()").fetchone()[0]
    return int(created_id)


def _empty_like(value: Any) -> bool:
    if value is None:
        return True
    if isinstance(value, str):
        return not value.strip()
    return False


def _merge_row_values(
    *,
    table_name: str,
    target_row: sqlite3.Row,
    source_row: dict[str, Any],
    mutable_columns: list[str],
    prefer_incoming: bool,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    updates: dict[str, Any] = {}
    conflicts: list[dict[str, Any]] = []

    for column in mutable_columns:
        source_value = source_row.get(column)
        target_value = target_row[column]

        if _empty_like(source_value):
            continue

        if _empty_like(target_value):
            updates[column] = source_value
            continue

        if target_value == source_value:
            continue

        if prefer_incoming:
            updates[column] = source_value
            continue

        conflicts.append(
            {
                "table": table_name,
                "target_id": int(target_row["id"]),
                "column": column,
                "target_value": target_value,
                "incoming_value": source_value,
            }
        )

    return updates, conflicts


def merge_databases(
    *,
    base_db: Path,
    incoming_db: Path,
    output_db: Path,
    prefer_incoming: bool,
) -> dict[str, Any]:
    output_db.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(base_db, output_db)

    target_conn = _connect(output_db, read_only=False)
    source_conn = _connect(incoming_db, read_only=True)

    try:
        _ensure_annee_universitaire_triplet_uniqueness(target_conn)
        target_columns = {spec.name: _table_columns(target_conn, spec.name) for spec in TABLE_SPECS}
        source_columns = {spec.name: _table_columns(source_conn, spec.name) for spec in TABLE_SPECS}

        id_maps: dict[str, dict[int, int]] = {spec.name: {} for spec in TABLE_SPECS}
        report: dict[str, Any] = {
            "base_db": str(base_db),
            "incoming_db": str(incoming_db),
            "output_db": str(output_db),
            "prefer_incoming": prefer_incoming,
            "prefer_source": prefer_incoming,
            "tables": {},
            "conflicts": [],
        }

        for spec in TABLE_SPECS:
            t_columns = target_columns[spec.name]
            s_columns = source_columns[spec.name]
            common_columns = [column for column in t_columns if column in s_columns]
            if "id" not in common_columns:
                raise RuntimeError(f"Table '{spec.name}' is missing mandatory 'id' column in one database")

            for key_column in spec.key_columns:
                if key_column not in common_columns:
                    raise RuntimeError(f"Table '{spec.name}' key column '{key_column}' is missing in one database")

            for fk_column in spec.foreign_keys:
                if fk_column not in common_columns:
                    raise RuntimeError(f"Table '{spec.name}' FK column '{fk_column}' is missing in one database")

            mutable_columns = [
                column
                for column in common_columns
                if column != "id" and column not in spec.key_columns
            ]

            source_rows = source_conn.execute(
                f"SELECT {', '.join(common_columns)} FROM {spec.name} ORDER BY id"
            ).fetchall()

            inserted = 0
            updated = 0
            skipped = 0
            table_conflicts = 0

            for source_row in source_rows:
                raw_row = dict(source_row)
                source_id = int(raw_row["id"])
                transformed = dict(raw_row)

                for fk_column, parent_table in spec.foreign_keys.items():
                    current = transformed.get(fk_column)
                    if current is None:
                        continue
                    mapped = id_maps[parent_table].get(int(current))
                    if mapped is None:
                        raise RuntimeError(
                            f"Cannot map {spec.name}.{fk_column}={current} because parent '{parent_table}' was not mapped yet"
                        )
                    transformed[fk_column] = mapped

                if spec.always_insert:
                    created_id = _insert_row(target_conn, spec.name, transformed)
                    id_maps[spec.name][source_id] = created_id
                    inserted += 1
                    continue

                key_values = tuple(transformed[column] for column in spec.key_columns)
                lookup_sql, lookup_params = _build_lookup_query(spec.name, spec.key_columns, key_values)
                existing = target_conn.execute(lookup_sql, lookup_params).fetchone()

                if existing is None:
                    created_id = _insert_row(target_conn, spec.name, transformed)
                    id_maps[spec.name][source_id] = created_id
                    inserted += 1
                    continue

                existing_id = int(existing["id"])
                id_maps[spec.name][source_id] = existing_id
                updates, conflicts = _merge_row_values(
                    table_name=spec.name,
                    target_row=existing,
                    source_row=transformed,
                    mutable_columns=mutable_columns,
                    prefer_incoming=prefer_incoming,
                )

                if updates:
                    set_clause = ", ".join(f"{column} = ?" for column in updates)
                    values = [updates[column] for column in updates]
                    values.append(existing_id)
                    target_conn.execute(f"UPDATE {spec.name} SET {set_clause} WHERE id = ?", values)
                    updated += 1
                else:
                    skipped += 1

                if conflicts:
                    table_conflicts += len(conflicts)
                    for item in conflicts:
                        item["incoming_id"] = source_id
                        item["key"] = dict(zip(spec.key_columns, key_values))
                    report["conflicts"].extend(conflicts)

            report["tables"][spec.name] = {
                "incoming_rows": len(source_rows),
                "inserted": inserted,
                "updated": updated,
                "skipped": skipped,
                "conflicts": table_conflicts,
            }

        fk_issues = target_conn.execute("PRAGMA foreign_key_check").fetchall()
        report["foreign_key_issues"] = [dict(row) for row in fk_issues]
        if fk_issues:
            target_conn.rollback()
            raise RuntimeError(f"Foreign key check failed with {len(fk_issues)} issue(s)")
        target_conn.commit()
        return report
    finally:
        source_conn.close()
        target_conn.close()


def _load_jsonl(path: Path) -> list[dict[str, Any]]:
    if not path.exists():
        return []

    items: list[dict[str, Any]] = []
    with path.open("r", encoding="utf-8") as handle:
        for raw_line in handle:
            line = raw_line.strip()
            if not line:
                continue
            try:
                loaded = json.loads(line)
            except json.JSONDecodeError:
                continue
            if isinstance(loaded, dict):
                items.append(loaded)
    return items


def _pick_canonical_pending(first: dict[str, Any], second: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
    first_has_student = first.get("student_id") is not None
    second_has_student = second.get("student_id") is not None
    if first_has_student and not second_has_student:
        return first, second
    if second_has_student and not first_has_student:
        return second, first

    first_dt = _parse_dt(first.get("created_at"))
    second_dt = _parse_dt(second.get("created_at"))
    if first_dt <= second_dt:
        return first, second
    return second, first


def _merge_pending_record(base: dict[str, Any], duplicate: dict[str, Any]) -> dict[str, Any]:
    merged = dict(base)

    if merged.get("student_id") is None and duplicate.get("student_id") is not None:
        merged["student_id"] = duplicate.get("student_id")

    merged_source = {}
    if isinstance(base.get("source"), dict):
        merged_source.update(base["source"])
    if isinstance(duplicate.get("source"), dict):
        merged_source.update(duplicate["source"])
    if merged_source:
        merged["source"] = merged_source

    base_generated = str(base.get("generated_matricule") or "").strip()
    duplicate_generated = str(duplicate.get("generated_matricule") or "").strip()
    aliases = merged.get("alternative_generated_matricules")
    if not isinstance(aliases, list):
        aliases = []
    alias_values = {str(item).strip() for item in aliases if str(item).strip()}
    if duplicate_generated and duplicate_generated != base_generated:
        alias_values.add(duplicate_generated)
    if base_generated:
        alias_values.discard(base_generated)
    merged["alternative_generated_matricules"] = sorted(alias_values)

    duplicate_ids = merged.get("merged_duplicate_case_ids")
    if not isinstance(duplicate_ids, list):
        duplicate_ids = []
    duplicate_case_id = str(duplicate.get("case_id") or "").strip()
    if duplicate_case_id and duplicate_case_id not in duplicate_ids:
        duplicate_ids.append(duplicate_case_id)
    merged["merged_duplicate_case_ids"] = sorted(duplicate_ids)
    return merged


def merge_pending_files(
    *,
    base_pending: Path,
    incoming_pending: Path,
    output_pending: Path,
) -> dict[str, Any]:
    base_rows = _load_jsonl(base_pending)
    incoming_rows = _load_jsonl(incoming_pending)
    combined = base_rows + incoming_rows

    by_case_id: dict[str, dict[str, Any]] = {}
    without_case_id: list[dict[str, Any]] = []

    for row in combined:
        case_id = str(row.get("case_id") or "").strip()
        if not case_id:
            without_case_id.append(row)
            continue

        current = by_case_id.get(case_id)
        if current is None:
            by_case_id[case_id] = row
            continue

        current_dt = _parse_dt(current.get("created_at"))
        incoming_dt = _parse_dt(row.get("created_at"))
        if incoming_dt >= current_dt:
            by_case_id[case_id] = row

    unique_rows = list(by_case_id.values()) + without_case_id

    dedup_pending: dict[tuple[str, str, str], dict[str, Any]] = {}
    passthrough: list[dict[str, Any]] = []
    pending_collapsed = 0

    for row in unique_rows:
        status = str(row.get("status") or "").strip().lower()
        if status != "pending":
            passthrough.append(row)
            continue

        key = (
            _normalize_text(row.get("nom")),
            _normalize_text(row.get("prenom")),
            _normalize_text(row.get("annee_univ")),
        )
        if key not in dedup_pending:
            dedup_pending[key] = row
            continue

        winner, loser = _pick_canonical_pending(dedup_pending[key], row)
        dedup_pending[key] = _merge_pending_record(winner, loser)
        pending_collapsed += 1

    merged_rows = passthrough + list(dedup_pending.values())
    merged_rows.sort(key=lambda item: _parse_dt(item.get("created_at")))

    output_pending.parent.mkdir(parents=True, exist_ok=True)
    with output_pending.open("w", encoding="utf-8") as handle:
        for row in merged_rows:
            handle.write(json.dumps(row, ensure_ascii=False) + "\n")

    return {
        "base_pending_rows": len(base_rows),
        "incoming_pending_rows": len(incoming_rows),
        "merged_rows": len(merged_rows),
        "case_id_dedup_removed": len(combined) - len(unique_rows),
        "pending_identity_collapsed": pending_collapsed,
        "output_pending": str(output_pending),
    }


def _parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Merge two branch data snapshots (SQLite DB + pending matricule JSONL) into one consistent output."
    )
    parser.add_argument("--base-db", required=True, help="Path to the base branch SQLite database file.")
    parser.add_argument("--incoming-db", required=True, help="Path to the incoming branch SQLite database file.")
    parser.add_argument("--output-db", required=True, help="Path for the merged SQLite database output.")
    parser.add_argument(
        "--prefer-incoming",
        dest="prefer_incoming",
        action="store_true",
        help="If set, conflicting non-empty scalar values are overwritten by incoming DB values.",
    )
    parser.add_argument(
        "--prefer-source",
        dest="prefer_incoming",
        action="store_true",
        help=argparse.SUPPRESS,
    )
    parser.add_argument("--base-pending", help="Path to base pending_matricules.jsonl file.")
    parser.add_argument("--incoming-pending", help="Path to incoming pending_matricules.jsonl file.")
    parser.add_argument("--output-pending", help="Path for merged pending_matricules.jsonl.")
    parser.add_argument(
        "--report-file",
        default="tmp/merged_data_report.json",
        help="Path to write merge report JSON (default: tmp/merged_data_report.json).",
    )
    return parser.parse_args()


def main() -> None:
    args = _parse_args()

    base_db = Path(args.base_db).resolve()
    incoming_db = Path(args.incoming_db).resolve()
    output_db = Path(args.output_db).resolve()
    report_file = Path(args.report_file).resolve()

    if not base_db.exists():
        raise FileNotFoundError(f"Base DB not found: {base_db}")
    if not incoming_db.exists():
        raise FileNotFoundError(f"Incoming DB not found: {incoming_db}")
    if output_db == base_db or output_db == incoming_db:
        raise ValueError("output-db must be different from input DB paths")

    db_report = merge_databases(
        base_db=base_db,
        incoming_db=incoming_db,
        output_db=output_db,
        prefer_incoming=bool(args.prefer_incoming),
    )

    pending_report: dict[str, Any] | None = None
    if args.base_pending or args.incoming_pending or args.output_pending:
        if not (args.base_pending and args.incoming_pending and args.output_pending):
            raise ValueError("To merge pending files, provide all three: --base-pending, --incoming-pending, --output-pending")
        pending_report = merge_pending_files(
            base_pending=Path(args.base_pending).resolve(),
            incoming_pending=Path(args.incoming_pending).resolve(),
            output_pending=Path(args.output_pending).resolve(),
        )

    final_report: dict[str, Any] = {
        "database_merge": db_report,
        "pending_merge": pending_report,
    }

    report_file.parent.mkdir(parents=True, exist_ok=True)
    report_file.write_text(json.dumps(final_report, indent=2, ensure_ascii=False), encoding="utf-8")

    print(f"Merged DB written to: {output_db}")
    if pending_report:
        print(f"Merged pending file written to: {pending_report['output_pending']}")
    print(f"Merge report written to: {report_file}")
    print(f"Conflicts captured: {len(db_report.get('conflicts', []))}")
    fk_issues = db_report.get("foreign_key_issues") or []
    print(f"Foreign key issues in output: {len(fk_issues)}")


if __name__ == "__main__":
    main()
