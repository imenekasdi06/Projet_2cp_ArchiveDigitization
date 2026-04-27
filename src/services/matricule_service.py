from __future__ import annotations

import json
import re
import unicodedata
from difflib import SequenceMatcher
from datetime import datetime
from pathlib import Path
from typing import Any
from uuid import uuid4

from sqlalchemy import func
from sqlalchemy.orm import Session

from src.Database.models import (
    AnneeUniversitaire,
    Etudiant,
    Formation,
    Inscription,
    InscriptionPeriode,
    RechercheNameLog,
    Resultat,
    VariationNom,
)


PENDING_MATRICULES_FILE = Path("tmp/pending_matricules.jsonl")
MATRICULE_CONFLICTS_FILE = Path("tmp/matricule_conflicts.jsonl")
PERMANENT_MATRICULE_RE = re.compile(r"^00(?P<yy>\d{2})/(?P<rank>\d{4})$")


def _normalize_text(value: str | None) -> str:
    if not value:
        return ""
    no_accents = unicodedata.normalize("NFKD", str(value))
    no_accents = "".join(char for char in no_accents if not unicodedata.combining(char))
    lowered = no_accents.lower().strip()
    lowered = re.sub(r"[^a-z0-9 ]", " ", lowered)
    return re.sub(r"\s+", " ", lowered).strip()


def _strip_ui_suggestion_noise(value: str | None) -> str:
    text = str(value or "").strip()
    if not text:
        return ""
    marker = "correspondances similaires"
    idx = text.lower().find(marker)
    if idx > 0:
        text = text[:idx].strip()
    return re.sub(r"\s+", " ", text).strip()


def _safe_token(value: str | None, length: int = 4) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9]", "", value or "").upper()
    if not cleaned:
        return "X" * length
    return cleaned[:length].ljust(length, "X")


def _year_token(annee_univ: str | None) -> str:
    if not annee_univ:
        return datetime.now().strftime("%y")
    match = re.search(r"(\d{4})", annee_univ)
    if not match:
        return datetime.now().strftime("%y")
    return match.group(1)[-2:]


def _matricule_exists(db: Session, matricule: str) -> bool:
    return db.query(Etudiant.id).filter(Etudiant.matricule == matricule).first() is not None


def _is_temporary_matricule(matricule: str | None) -> bool:
    return str(matricule or "").strip().upper().startswith("TMP-")


def _is_generated_permanent_matricule(matricule: str | None) -> bool:
    return bool(PERMANENT_MATRICULE_RE.match(str(matricule or "").strip()))


def _parse_level(level_value: str | int | None) -> int | None:
    if level_value is None:
        return None

    if isinstance(level_value, int):
        return level_value if level_value > 0 else None

    text = str(level_value).strip()
    if not text:
        return None

    match = re.search(r"\d+", text)
    if not match:
        return None

    try:
        parsed = int(match.group(0))
    except ValueError:
        return None
    return parsed if parsed > 0 else None


def _parse_academic_year_bounds(academic_year: str | None) -> tuple[int | None, int | None]:
    text = str(academic_year or "").strip()
    years = [int(item) for item in re.findall(r"\d{4}", text)]

    if len(years) >= 2:
        start_year, end_year = years[0], years[1]
    elif len(years) == 1:
        start_year, end_year = years[0], years[0] + 1
    else:
        return None, None

    if end_year <= start_year:
        end_year = start_year + 1

    return start_year, end_year


def find_student_by_identity(
    db: Session,
    *,
    nom: str,
    prenom: str,
    date_naissance: str | None = None,
) -> Etudiant | None:
    nom_n = _normalize_text(_strip_ui_suggestion_noise(nom))
    prenom_n = _normalize_text(_strip_ui_suggestion_noise(prenom))
    if not nom_n or not prenom_n:
        return None

    query = db.query(Etudiant).filter(
        func.lower(func.trim(Etudiant.nom)) == nom_n,
        func.lower(func.trim(Etudiant.prenom)) == prenom_n,
    )

    if date_naissance:
        query = query.filter(Etudiant.date_naissance == date_naissance)

    exact = query.order_by(Etudiant.id.asc()).first()
    if exact:
        return exact

    # Fallback: normalized comparison to prevent duplicate TMP creation
    # when accents/punctuation/spaces differ between OCR and database.
    candidates = db.query(Etudiant).order_by(Etudiant.id.asc()).all()
    for candidate in candidates:
        if _normalize_text(_strip_ui_suggestion_noise(candidate.nom)) != nom_n:
            continue
        if _normalize_text(_strip_ui_suggestion_noise(candidate.prenom)) != prenom_n:
            continue
        if date_naissance and candidate.date_naissance != date_naissance:
            continue
        return candidate

    return None


def _next_permanent_matricule(db: Session, *, yy: str) -> str:
    prefix = f"00{yy}/"
    rows = db.query(Etudiant.matricule).filter(Etudiant.matricule.like(f"{prefix}%")).all()
    max_rank = 0

    for row in rows:
        value = str(row[0] or "").strip()
        match = PERMANENT_MATRICULE_RE.match(value)
        if not match:
            continue
        if match.group("yy") != yy:
            continue
        rank = int(match.group("rank"))
        if rank > max_rank:
            max_rank = rank

    for offset in range(1, 10000):
        candidate = f"00{yy}/{max_rank + offset:04d}"
        if not _matricule_exists(db, candidate):
            return candidate

    raise RuntimeError("Failed to allocate unique permanent matricule")


def _generate_unique_matricule(
    db: Session,
    *,
    nom: str,
    prenom: str,
    annee_univ: str | None,
    temporary: bool,
) -> str:
    prefix = "TMP" if temporary else "ETU"
    year = _year_token(annee_univ)
    token = f"{_safe_token(nom, 3)}{_safe_token(prenom, 2)}"

    for _ in range(30):
        suffix = uuid4().hex[:5].upper()
        candidate = f"{prefix}-{year}-{token}-{suffix}"
        if not _matricule_exists(db, candidate):
            return candidate

    fallback = f"{prefix}-{year}-{uuid4().hex[:10].upper()}"
    if _matricule_exists(db, fallback):
        raise RuntimeError("Failed to generate a unique matricule")
    return fallback


def _find_existing_matricule(
    db: Session,
    *,
    nom: str,
    prenom: str,
    date_naissance: str | None = None,
) -> str | None:
    candidate = find_student_by_identity(
        db,
        nom=nom,
        prenom=prenom,
        date_naissance=date_naissance,
    )
    if candidate and candidate.matricule:
        return candidate.matricule
    return None


def _pending_identity_key(*, nom: str, prenom: str, annee_univ: str | None) -> tuple[str, str, str]:
    return (
        _normalize_text(nom),
        _normalize_text(prenom),
        _normalize_text(annee_univ),
    )


def append_pending_matricule_case(
    *,
    nom: str,
    prenom: str,
    generated_matricule: str,
    annee_univ: str | None,
    student_id: int | None = None,
    source: dict[str, Any] | None = None,
    pending_file: str | Path = PENDING_MATRICULES_FILE,
) -> dict[str, Any]:
    target = Path(pending_file)
    key = _pending_identity_key(nom=nom, prenom=prenom, annee_univ=annee_univ)
    existing_cases = load_pending_matricule_cases(target)

    for existing in reversed(existing_cases):
        if str(existing.get("status") or "").lower() != "pending":
            continue
        existing_key = _pending_identity_key(
            nom=str(existing.get("nom") or ""),
            prenom=str(existing.get("prenom") or ""),
            annee_univ=str(existing.get("annee_univ") or ""),
        )
        if existing_key != key:
            continue

        changed = False

        if student_id is not None and existing.get("student_id") is None:
            existing["student_id"] = int(student_id)
            changed = True

        if source and isinstance(source, dict):
            current_source = existing.get("source")
            if not isinstance(current_source, dict):
                current_source = {}
            merged_source = {**current_source, **source}
            if merged_source != current_source:
                existing["source"] = merged_source
                changed = True

        current_generated = str(existing.get("generated_matricule") or "").strip()
        incoming_generated = str(generated_matricule or "").strip()
        if incoming_generated and current_generated and incoming_generated != current_generated:
            aliases = existing.get("alternative_generated_matricules")
            if not isinstance(aliases, list):
                aliases = []
            alias_values = {str(item).strip() for item in aliases if str(item).strip()}
            alias_values.add(incoming_generated)
            if current_generated:
                alias_values.discard(current_generated)
            merged_aliases = sorted(alias_values)
            if merged_aliases != aliases:
                existing["alternative_generated_matricules"] = merged_aliases
                changed = True

        if changed:
            _write_pending_cases(existing_cases, target)
        return existing

    record = {
        "case_id": uuid4().hex,
        "created_at": datetime.utcnow().isoformat() + "Z",
        "status": "pending",
        "student_id": student_id,
        "nom": nom,
        "prenom": prenom,
        "annee_univ": annee_univ,
        "generated_matricule": generated_matricule,
        "source": source or {},
    }

    target.parent.mkdir(parents=True, exist_ok=True)
    with target.open("a", encoding="utf-8") as handle:
        handle.write(json.dumps(record, ensure_ascii=False) + "\n")

    return record


def _student_snapshot(student: Etudiant | None) -> dict[str, Any] | None:
    if not student:
        return None
    return {
        "student_id": int(student.id),
        "nom": student.nom,
        "prenom": student.prenom,
        "matricule": student.matricule,
    }


def load_matricule_conflicts(
    conflicts_file: str | Path = MATRICULE_CONFLICTS_FILE,
) -> list[dict[str, Any]]:
    target = Path(conflicts_file)
    if not target.exists():
        return []

    rows: list[dict[str, Any]] = []
    with target.open("r", encoding="utf-8") as handle:
        for line in handle:
            raw = line.strip()
            if not raw:
                continue
            try:
                rows.append(json.loads(raw))
            except json.JSONDecodeError:
                continue
    return rows


def _write_matricule_conflicts(
    rows: list[dict[str, Any]],
    conflicts_file: str | Path = MATRICULE_CONFLICTS_FILE,
) -> None:
    target = Path(conflicts_file)
    target.parent.mkdir(parents=True, exist_ok=True)
    with target.open("w", encoding="utf-8") as handle:
        for row in rows:
            handle.write(json.dumps(row, ensure_ascii=False) + "\n")


def append_matricule_conflict_case(
    *,
    candidate_student: Etudiant,
    owner_student: Etudiant,
    provided_matricule: str,
    reason: str,
    context: dict[str, Any] | None = None,
    conflicts_file: str | Path = MATRICULE_CONFLICTS_FILE,
) -> dict[str, Any]:
    existing = load_matricule_conflicts(conflicts_file)
    for row in existing:
        if row.get("status") != "open":
            continue
        if str(row.get("provided_matricule") or "") != str(provided_matricule or ""):
            continue
        if int(row.get("candidate_student_id") or -1) != int(candidate_student.id):
            continue
        if int(row.get("owner_student_id") or -1) != int(owner_student.id):
            continue
        return row

    record = {
        "conflict_id": uuid4().hex,
        "created_at": datetime.utcnow().isoformat() + "Z",
        "status": "open",
        "reason": reason,
        "provided_matricule": str(provided_matricule or "").strip(),
        "candidate_student_id": int(candidate_student.id),
        "owner_student_id": int(owner_student.id),
        "candidate_student": _student_snapshot(candidate_student),
        "owner_student": _student_snapshot(owner_student),
        "context": context or {},
        "resolution": None,
    }
    existing.append(record)
    _write_matricule_conflicts(existing, conflicts_file)
    return record


def list_matricule_conflicts(
    *,
    status: str | None = None,
    conflicts_file: str | Path = MATRICULE_CONFLICTS_FILE,
) -> list[dict[str, Any]]:
    rows = load_matricule_conflicts(conflicts_file)
    if not status:
        return rows
    target = str(status).strip().lower()
    return [row for row in rows if str(row.get("status") or "").lower() == target]


def get_matricule_conflict_by_id(
    conflict_id: str,
    *,
    conflicts_file: str | Path = MATRICULE_CONFLICTS_FILE,
) -> dict[str, Any] | None:
    cid = str(conflict_id or "").strip()
    if not cid:
        return None
    for row in load_matricule_conflicts(conflicts_file):
        if str(row.get("conflict_id") or "") == cid:
            return row
    return None


def resolve_matricule_conflict_case(
    conflict_id: str,
    *,
    resolution: dict[str, Any],
    conflicts_file: str | Path = MATRICULE_CONFLICTS_FILE,
) -> dict[str, Any] | None:
    cid = str(conflict_id or "").strip()
    if not cid:
        return None

    rows = load_matricule_conflicts(conflicts_file)
    updated: dict[str, Any] | None = None
    for row in rows:
        if str(row.get("conflict_id") or "") != cid:
            continue
        row["status"] = "resolved"
        row["resolved_at"] = datetime.utcnow().isoformat() + "Z"
        row["resolution"] = resolution
        updated = row
        break

    if updated is None:
        return None

    _write_matricule_conflicts(rows, conflicts_file)
    return updated


def resolve_student_matricule(
    db: Session,
    *,
    nom: str,
    prenom: str,
    annee_univ: str | None,
    is_first_year: bool,
    provided_matricule: str | None = None,
    date_naissance: str | None = None,
    source: dict[str, Any] | None = None,
    pending_file: str | Path = PENDING_MATRICULES_FILE,
) -> dict[str, Any]:
    matched_student = find_student_by_identity(
        db,
        nom=nom,
        prenom=prenom,
        date_naissance=date_naissance,
    )

    normalized_input = (provided_matricule or "").strip()
    if normalized_input:
        owner = db.query(Etudiant).filter(Etudiant.matricule == normalized_input).first()
        if owner and matched_student and owner.id != matched_student.id:
            conflict = append_matricule_conflict_case(
                candidate_student=matched_student,
                owner_student=owner,
                provided_matricule=normalized_input,
                reason="provided_matricule_already_assigned",
                context=source or {},
            )
            return {
                "matricule": matched_student.matricule,
                "source": "provided_conflict",
                "needs_review": True,
                "pending_case": None,
                "matched_student_id": int(matched_student.id),
                "conflict": conflict,
            }

        return {
            "matricule": normalized_input,
            "source": "provided",
            "needs_review": False,
            "pending_case": None,
            "matched_student_id": int(matched_student.id) if matched_student else (int(owner.id) if owner else None),
            "conflict": None,
        }

    existing = _find_existing_matricule(
        db,
        nom=nom,
        prenom=prenom,
        date_naissance=date_naissance,
    )
    if existing:
        return {
            "matricule": existing,
            "source": "history",
            "needs_review": False,
            "pending_case": None,
            "matched_student_id": int(matched_student.id) if matched_student else None,
            "conflict": None,
        }

    temporary = _generate_unique_matricule(
        db,
        nom=nom,
        prenom=prenom,
        annee_univ=annee_univ,
        temporary=True,
    )
    pending = append_pending_matricule_case(
        nom=nom,
        prenom=prenom,
        generated_matricule=temporary,
        annee_univ=annee_univ,
        source=source,
        pending_file=pending_file,
    )
    final_matricule = str(pending.get("generated_matricule") or "").strip() or temporary
    return {
        "matricule": final_matricule,
        "source": "generated_temporary",
        "needs_review": True,
        "pending_case": pending,
        "matched_student_id": int(matched_student.id) if matched_student else None,
        "conflict": None,
    }


def convert_temporary_matricule_to_permanent(
    db: Session,
    *,
    temporary_matricule: str,
    annee_univ: str | None = None,
    provided_permanent_matricule: str | None = None,
) -> dict[str, Any]:
    temporary_cleaned = (temporary_matricule or "").strip()
    if not temporary_cleaned:
        raise ValueError("temporary_matricule is required")

    student = db.query(Etudiant).filter(Etudiant.matricule == temporary_cleaned).first()
    if not student:
        raise ValueError("Temporary matricule not found")

    if not temporary_cleaned.upper().startswith("TMP-"):
        return {
            "student_id": student.id,
            "old_matricule": temporary_cleaned,
            "new_matricule": temporary_cleaned,
            "changed": False,
            "reason": "already_permanent_or_non_temporary",
        }

    explicit_permanent = (provided_permanent_matricule or "").strip()
    if explicit_permanent:
        current_owner = db.query(Etudiant).filter(Etudiant.matricule == explicit_permanent).first()
        if current_owner and current_owner.id != student.id:
            raise ValueError("provided_permanent_matricule is already assigned to another student")
        new_matricule = explicit_permanent
    else:
        yy = _year_token(annee_univ)
        new_matricule = _next_permanent_matricule(db, yy=yy)

    if new_matricule == temporary_cleaned:
        return {
            "student_id": student.id,
            "old_matricule": temporary_cleaned,
            "new_matricule": new_matricule,
            "changed": False,
            "reason": "same_matricule",
        }

    student.matricule = new_matricule
    db.flush()

    return {
        "student_id": student.id,
        "old_matricule": temporary_cleaned,
        "new_matricule": new_matricule,
        "changed": True,
    }


def _collect_student_level_year_data(db: Session, *, student_id: int) -> list[dict[str, Any]]:
    inscriptions = (
        db.query(Inscription)
        .join(Formation, Formation.id == Inscription.formation_id)
        .join(AnneeUniversitaire, AnneeUniversitaire.id == Formation.annee_univ_id)
        .filter(Inscription.etudiant_id == student_id)
        .all()
    )

    rows: list[dict[str, Any]] = []
    for inscription in inscriptions:
        formation = inscription.formation
        annee = formation.annee_universitaire if formation else None

        level = inscription.niveau
        if level is None:
            level = _parse_level(annee.annee if annee else None)

        start_year = inscription.academic_year_start
        end_year = inscription.academic_year_end
        if start_year is None and annee and annee.date_debut:
            start_year = int(annee.date_debut.year)
        if end_year is None and annee and annee.date_fin:
            end_year = int(annee.date_fin.year)

        rows.append(
            {
                "inscription_id": int(inscription.id),
                "level": int(level) if level is not None else None,
                "start_year": int(start_year) if start_year is not None else None,
                "end_year": int(end_year) if end_year is not None else None,
            }
        )

    return rows


def maybe_generate_permanent_matricule(db: Session, *, student_id: int) -> dict[str, Any]:
    student = db.query(Etudiant).filter(Etudiant.id == student_id).first()
    if not student:
        raise ValueError("Student not found")

    if not _is_temporary_matricule(student.matricule):
        return {
            "changed": False,
            "student_id": int(student.id),
            "reason": "student_not_temporary",
            "matricule": student.matricule,
        }

    level_rows = _collect_student_level_year_data(db, student_id=student_id)
    levels = {row.get("level") for row in level_rows if row.get("level") is not None}
    required_levels = {1, 2, 3, 4}
    if not required_levels.issubset(levels):
        return {
            "changed": False,
            "student_id": int(student.id),
            "reason": "missing_levels",
            "levels_found": sorted(int(item) for item in levels if item is not None),
            "matricule": student.matricule,
        }

    level_one_starts = [
        int(row["start_year"])
        for row in level_rows
        if row.get("level") == 1 and row.get("start_year") is not None
    ]
    if not level_one_starts:
        return {
            "changed": False,
            "student_id": int(student.id),
            "reason": "missing_level_one_year",
            "matricule": student.matricule,
        }

    first_year = min(level_one_starts)
    yy = str(first_year)[-2:]
    new_matricule = _next_permanent_matricule(db, yy=yy)

    old_matricule = student.matricule
    student.matricule = new_matricule
    db.flush()

    return {
        "changed": True,
        "student_id": int(student.id),
        "old_matricule": old_matricule,
        "new_matricule": new_matricule,
        "yy": yy,
        "first_level_year": first_year,
        "reason": "generated_after_four_levels",
    }


def apply_provided_matricule(
    db: Session,
    *,
    student_id: int,
    provided_matricule: str,
    context: dict[str, Any] | None = None,
) -> dict[str, Any]:
    student = db.query(Etudiant).filter(Etudiant.id == student_id).first()
    if not student:
        raise ValueError("Student not found")

    value = str(provided_matricule or "").strip()
    if not value:
        return {
            "changed": False,
            "student_id": int(student.id),
            "reason": "empty_provided_matricule",
            "matricule": student.matricule,
            "conflict": None,
        }

    owner = db.query(Etudiant).filter(Etudiant.matricule == value).first()
    if owner and owner.id != student.id:
        conflict = append_matricule_conflict_case(
            candidate_student=student,
            owner_student=owner,
            provided_matricule=value,
            reason="provided_matricule_already_assigned",
            context=context or {},
        )
        return {
            "changed": False,
            "student_id": int(student.id),
            "reason": "conflict",
            "matricule": student.matricule,
            "conflict": conflict,
        }

    if student.matricule == value:
        return {
            "changed": False,
            "student_id": int(student.id),
            "reason": "already_set",
            "matricule": student.matricule,
            "conflict": None,
        }

    old_matricule = student.matricule
    student.matricule = value
    db.flush()
    return {
        "changed": True,
        "student_id": int(student.id),
        "old_matricule": old_matricule,
        "new_matricule": value,
        "reason": "provided_matricule_applied",
        "conflict": None,
    }


def apply_matricule_lifecycle_rules(
    db: Session,
    *,
    student_id: int,
    provided_matricule: str | None,
    context: dict[str, Any] | None = None,
) -> dict[str, Any]:
    provided = str(provided_matricule or "").strip()
    if provided:
        return {
            "path": "provided",
            "result": apply_provided_matricule(
                db,
                student_id=student_id,
                provided_matricule=provided,
                context=context,
            ),
        }

    return {
        "path": "generated",
        "result": maybe_generate_permanent_matricule(db, student_id=student_id),
    }


def choose_student_matricule(
    db: Session,
    *,
    student_id: int,
    selected_matricule: str,
) -> dict[str, Any]:
    student = db.query(Etudiant).filter(Etudiant.id == student_id).first()
    if not student:
        raise ValueError("Student not found")

    matricule = str(selected_matricule or "").strip()
    if not matricule:
        raise ValueError("selected_matricule is required")

    owner = db.query(Etudiant).filter(Etudiant.matricule == matricule).first()
    if owner and owner.id != student.id:
        raise ValueError("Selected matricule is already assigned to another student")

    old_matricule = student.matricule
    student.matricule = matricule
    db.flush()
    return {
        "student_id": int(student.id),
        "old_matricule": old_matricule,
        "new_matricule": matricule,
        "changed": old_matricule != matricule,
    }


def merge_students(
    db: Session,
    *,
    source_student_id: int,
    target_student_id: int,
) -> dict[str, Any]:
    if source_student_id == target_student_id:
        raise ValueError("source_student_id and target_student_id must be different")

    source = db.query(Etudiant).filter(Etudiant.id == source_student_id).first()
    target = db.query(Etudiant).filter(Etudiant.id == target_student_id).first()
    if not source or not target:
        raise ValueError("Source or target student not found")

    moved_inscriptions = 0
    merged_inscriptions = 0
    moved_periods = 0
    merged_periods = 0
    moved_resultats = 0
    merged_resultats = 0

    def _delete_results_for_period(period_id: int) -> int:
        rows = db.query(Resultat).filter(Resultat.inscriptionPer_id == period_id).all()
        deleted = 0
        for row in rows:
            db.delete(row)
            deleted += 1
        return deleted

    source_inscriptions = db.query(Inscription).filter(Inscription.etudiant_id == source.id).all()
    for source_inscription in source_inscriptions:
        target_inscription = (
            db.query(Inscription)
            .filter(
                Inscription.etudiant_id == target.id,
                Inscription.formation_id == source_inscription.formation_id,
            )
            .first()
        )

        if target_inscription is None:
            source_inscription.etudiant_id = target.id
            moved_inscriptions += 1
            continue

        merged_inscriptions += 1
        if source_inscription.groupe_id is not None:
            target_inscription.groupe_id = source_inscription.groupe_id
        if source_inscription.moy is not None:
            target_inscription.moy = source_inscription.moy
        if source_inscription.rang is not None:
            target_inscription.rang = source_inscription.rang
        if source_inscription.decisionJury:
            target_inscription.decisionJury = source_inscription.decisionJury
        if source_inscription.observation:
            target_inscription.observation = source_inscription.observation
        if source_inscription.niveau is not None:
            target_inscription.niveau = source_inscription.niveau
        if source_inscription.academic_year_start is not None:
            if target_inscription.academic_year_start is None:
                target_inscription.academic_year_start = source_inscription.academic_year_start
            else:
                target_inscription.academic_year_start = min(
                    int(target_inscription.academic_year_start),
                    int(source_inscription.academic_year_start),
                )
        if source_inscription.academic_year_end is not None:
            if target_inscription.academic_year_end is None:
                target_inscription.academic_year_end = source_inscription.academic_year_end
            else:
                target_inscription.academic_year_end = max(
                    int(target_inscription.academic_year_end),
                    int(source_inscription.academic_year_end),
                )

        source_periods = db.query(InscriptionPeriode).filter(InscriptionPeriode.inscription_id == source_inscription.id).all()
        for source_period in source_periods:
            target_period = (
                db.query(InscriptionPeriode)
                .filter(
                    InscriptionPeriode.inscription_id == target_inscription.id,
                    InscriptionPeriode.periodepgm_id == source_period.periodepgm_id,
                )
                .first()
            )

            if target_period is None:
                source_period.inscription_id = target_inscription.id
                moved_periods += 1
                continue

            merged_periods += 1
            if source_period.groupe_id is not None:
                target_period.groupe_id = source_period.groupe_id
            if source_period.moy is not None:
                target_period.moy = source_period.moy

            source_results = db.query(Resultat).filter(Resultat.inscriptionPer_id == source_period.id).all()
            for source_result in source_results:
                target_result = (
                    db.query(Resultat)
                    .filter(
                        Resultat.inscriptionPer_id == target_period.id,
                        Resultat.module_id == source_result.module_id,
                    )
                    .first()
                )

                if target_result is None:
                    source_result.inscriptionPer_id = target_period.id
                    moved_resultats += 1
                    continue

                merged_resultats += 1
                if source_result.moy is not None:
                    target_result.moy = source_result.moy
                if source_result.note_cc is not None:
                    target_result.note_cc = source_result.note_cc
                if source_result.note_exam is not None:
                    target_result.note_exam = source_result.note_exam
                db.delete(source_result)

            moved_resultats += _delete_results_for_period(int(source_period.id))
            db.delete(source_period)

        remaining_periods = db.query(InscriptionPeriode).filter(InscriptionPeriode.inscription_id == source_inscription.id).all()
        for remaining_period in remaining_periods:
            moved_resultats += _delete_results_for_period(int(remaining_period.id))
            db.delete(remaining_period)
        db.delete(source_inscription)

    source_variations = db.query(VariationNom).filter(VariationNom.etudiant_id == source.id).all()
    for source_variation in source_variations:
        target_variation = (
            db.query(VariationNom)
            .filter(
                VariationNom.etudiant_id == target.id,
                VariationNom.variation == source_variation.variation,
            )
            .first()
        )
        if target_variation is None:
            source_variation.etudiant_id = target.id
            continue

        target_variation.frequence = int(target_variation.frequence or 0) + int(source_variation.frequence or 0)
        if source_variation.derniere_utilisation and (
            not target_variation.derniere_utilisation
            or source_variation.derniere_utilisation > target_variation.derniere_utilisation
        ):
            target_variation.derniere_utilisation = source_variation.derniere_utilisation
        db.delete(source_variation)

    source_logs = db.query(RechercheNameLog).filter(RechercheNameLog.etudiant_id == source.id).all()
    for log in source_logs:
        log.etudiant_id = target.id

    # Safety pass: ensure no inscription still points to source before deleting it.
    lingering_inscriptions = db.query(Inscription).filter(Inscription.etudiant_id == source.id).all()
    for lingering in lingering_inscriptions:
        lingering.etudiant_id = target.id

    # Use direct DELETE to avoid ORM nullification side-effects on non-null FKs.
    db.query(Etudiant).filter(Etudiant.id == source.id).delete(synchronize_session=False)
    db.flush()

    return {
        "source_student_id": int(source_student_id),
        "target_student_id": int(target_student_id),
        "moved_inscriptions": moved_inscriptions,
        "merged_inscriptions": merged_inscriptions,
        "moved_periods": moved_periods,
        "merged_periods": merged_periods,
        "moved_resultats": moved_resultats,
        "merged_resultats": merged_resultats,
    }


def deduplicate_students_by_identity(
    db: Session,
    *,
    apply_changes: bool = False,
) -> dict[str, Any]:
    students = db.query(Etudiant).order_by(Etudiant.id.asc()).all()
    sanitized_students = 0

    if apply_changes:
        for student in students:
            clean_nom = _strip_ui_suggestion_noise(student.nom)
            clean_prenom = _strip_ui_suggestion_noise(student.prenom)
            changed = False
            if clean_nom and clean_nom != student.nom:
                student.nom = clean_nom
                changed = True
            if clean_prenom and clean_prenom != student.prenom:
                student.prenom = clean_prenom
                changed = True
            if changed:
                sanitized_students += 1

    groups: dict[tuple[str, str], list[Etudiant]] = {}

    for student in students:
        nom_key = _normalize_text(_strip_ui_suggestion_noise(student.nom))
        prenom_key = _normalize_text(_strip_ui_suggestion_noise(student.prenom))
        if not nom_key or not prenom_key:
            continue
        groups.setdefault((nom_key, prenom_key), []).append(student)

    duplicate_groups = [items for items in groups.values() if len(items) > 1]
    report_groups: list[dict[str, Any]] = []
    total_merged = 0

    for group in duplicate_groups:
        ordered = sorted(
            group,
            key=lambda item: (
                1 if _is_temporary_matricule(item.matricule) else 0,
                int(item.id),
            ),
        )
        target = ordered[0]
        sources = ordered[1:]

        preferred_non_tmp = next(
            (
                str(item.matricule).strip()
                for item in ordered
                if item.matricule and not _is_temporary_matricule(item.matricule)
            ),
            None,
        )

        canonical_nom = _strip_ui_suggestion_noise(target.nom) or target.nom
        canonical_prenom = _strip_ui_suggestion_noise(target.prenom) or target.prenom

        group_report: dict[str, Any] = {
            "identity_key": {
                "nom": _normalize_text(canonical_nom),
                "prenom": _normalize_text(canonical_prenom),
            },
            "target_student_id": int(target.id),
            "target_before": {
                "nom": target.nom,
                "prenom": target.prenom,
                "matricule": target.matricule,
            },
            "source_student_ids": [int(item.id) for item in sources],
            "source_students": [
                {
                    "id": int(item.id),
                    "nom": item.nom,
                    "prenom": item.prenom,
                    "matricule": item.matricule,
                }
                for item in sources
            ],
            "preferred_matricule": preferred_non_tmp,
            "applied": bool(apply_changes),
            "merge_details": [],
            "updated_target_name": False,
            "updated_target_matricule": False,
        }

        if apply_changes:
            cleaned_nom = _strip_ui_suggestion_noise(target.nom)
            cleaned_prenom = _strip_ui_suggestion_noise(target.prenom)
            if cleaned_nom and cleaned_nom != target.nom:
                target.nom = cleaned_nom
                group_report["updated_target_name"] = True
            if cleaned_prenom and cleaned_prenom != target.prenom:
                target.prenom = cleaned_prenom
                group_report["updated_target_name"] = True

            for source in sources:
                merge_info = merge_students(
                    db,
                    source_student_id=int(source.id),
                    target_student_id=int(target.id),
                )
                group_report["merge_details"].append(merge_info)
                total_merged += 1

            if preferred_non_tmp and str(target.matricule or "").strip() != preferred_non_tmp:
                try:
                    choose_student_matricule(
                        db,
                        student_id=int(target.id),
                        selected_matricule=preferred_non_tmp,
                    )
                    group_report["updated_target_matricule"] = True
                except Exception:
                    group_report["updated_target_matricule"] = False

            db.flush()

        report_groups.append(group_report)

    if apply_changes:
        db.flush()

    return {
        "total_students_scanned": len(students),
        "sanitized_students": sanitized_students if apply_changes else 0,
        "duplicate_groups": len(duplicate_groups),
        "planned_merges": sum(max(0, len(group) - 1) for group in duplicate_groups),
        "applied_merges": total_merged if apply_changes else 0,
        "groups": report_groups,
    }


def _extract_tmp_identity_token(matricule: str | None) -> str:
    value = str(matricule or "").strip().upper()
    match = re.match(r"^TMP-\d{2}-([A-Z0-9]+)-[A-Z0-9]+$", value)
    if not match:
        return ""
    return match.group(1)


def _is_fragmented_firstname_variant(source: str, target: str) -> bool:
    src = _normalize_text(_strip_ui_suggestion_noise(source))
    tgt = _normalize_text(_strip_ui_suggestion_noise(target))
    if not src or not tgt:
        return True
    if src == tgt:
        return True
    if src in tgt or tgt in src:
        return True
    ratio = SequenceMatcher(None, src, tgt).ratio()
    return ratio >= 0.78


def deduplicate_temporary_name_fragments(
    db: Session,
    *,
    apply_changes: bool = False,
) -> dict[str, Any]:
    tmp_students = (
        db.query(Etudiant)
        .filter(Etudiant.matricule.like("TMP-%"))
        .order_by(Etudiant.id.asc())
        .all()
    )

    buckets: dict[tuple[str, str], list[Etudiant]] = {}
    for student in tmp_students:
        nom_key = _normalize_text(_strip_ui_suggestion_noise(student.nom))
        token = _extract_tmp_identity_token(student.matricule)
        if not nom_key or not token:
            continue
        buckets.setdefault((nom_key, token), []).append(student)

    report_groups: list[dict[str, Any]] = []
    planned = 0
    applied = 0

    for (_nom_key, _token), members in buckets.items():
        if len(members) < 2:
            continue

        ranked = sorted(
            members,
            key=lambda item: (
                -len(_normalize_text(_strip_ui_suggestion_noise(item.prenom))),
                int(item.id),
            ),
        )
        target = ranked[0]
        sources: list[Etudiant] = []
        for candidate in ranked[1:]:
            if _is_fragmented_firstname_variant(candidate.prenom, target.prenom):
                sources.append(candidate)

        if not sources:
            continue

        planned += len(sources)
        group_report: dict[str, Any] = {
            "token": _token,
            "target_student_id": int(target.id),
            "target_before": {
                "nom": target.nom,
                "prenom": target.prenom,
                "matricule": target.matricule,
            },
            "source_students": [
                {
                    "id": int(src.id),
                    "nom": src.nom,
                    "prenom": src.prenom,
                    "matricule": src.matricule,
                }
                for src in sources
            ],
            "applied": bool(apply_changes),
            "merge_details": [],
        }

        if apply_changes:
            cleaned_target_nom = _strip_ui_suggestion_noise(target.nom)
            cleaned_target_prenom = _strip_ui_suggestion_noise(target.prenom)
            if cleaned_target_nom:
                target.nom = cleaned_target_nom
            if cleaned_target_prenom:
                target.prenom = cleaned_target_prenom

            for src in sources:
                merge_info = merge_students(
                    db,
                    source_student_id=int(src.id),
                    target_student_id=int(target.id),
                )
                applied += 1
                group_report["merge_details"].append(merge_info)

            db.flush()

        report_groups.append(group_report)

    if apply_changes:
        db.flush()

    return {
        "total_tmp_students_scanned": len(tmp_students),
        "candidate_groups": len(report_groups),
        "planned_merges": planned,
        "applied_merges": applied if apply_changes else 0,
        "groups": report_groups,
    }


def load_pending_matricule_cases(
    pending_file: str | Path = PENDING_MATRICULES_FILE,
) -> list[dict[str, Any]]:
    target = Path(pending_file)
    if not target.exists():
        return []

    cases: list[dict[str, Any]] = []
    with target.open("r", encoding="utf-8") as handle:
        for line in handle:
            line = line.strip()
            if not line:
                continue
            try:
                cases.append(json.loads(line))
            except json.JSONDecodeError:
                continue
    return cases


def check_pending_cases_against_database(
    db: Session,
    pending_file: str | Path = PENDING_MATRICULES_FILE,
) -> dict[str, Any]:
    cases = load_pending_matricule_cases(pending_file)

    matches: list[dict[str, Any]] = []
    unresolved: list[dict[str, Any]] = []

    for case in cases:
        if case.get("status") != "pending":
            continue

        match_matricule = _find_existing_matricule(
            db,
            nom=case.get("nom", ""),
            prenom=case.get("prenom", ""),
        )

        if match_matricule and match_matricule != case.get("generated_matricule"):
            matches.append(
                {
                    "case_id": case.get("case_id"),
                    "nom": case.get("nom"),
                    "prenom": case.get("prenom"),
                    "temporary_matricule": case.get("generated_matricule"),
                    "found_matricule": match_matricule,
                    "student_id": case.get("student_id"),
                }
            )
        else:
            unresolved.append(case)

    return {
        "total_pending": len([c for c in cases if c.get("status") == "pending"]),
        "matches_found": len(matches),
        "unresolved_count": len(unresolved),
        "matches": matches,
        "unresolved": unresolved,
    }


def _write_pending_cases(cases: list[dict[str, Any]], pending_file: str | Path) -> None:
    target = Path(pending_file)
    target.parent.mkdir(parents=True, exist_ok=True)
    with target.open("w", encoding="utf-8") as handle:
        for record in cases:
            handle.write(json.dumps(record, ensure_ascii=False) + "\n")


def apply_pending_matricule_reconciliation(
    db: Session,
    *,
    preview: bool = True,
    pending_file: str | Path = PENDING_MATRICULES_FILE,
) -> dict[str, Any]:
    cases = load_pending_matricule_cases(pending_file)
    pending_cases = [case for case in cases if case.get("status") == "pending"]

    updates: list[dict[str, Any]] = []
    conflicts: list[dict[str, Any]] = []
    unchanged: list[dict[str, Any]] = []

    for case in pending_cases:
        case_id = case.get("case_id")
        temporary_matricule = case.get("generated_matricule")
        found_matricule = _find_existing_matricule(
            db,
            nom=case.get("nom", ""),
            prenom=case.get("prenom", ""),
        )

        if not found_matricule:
            unchanged.append(
                {
                    "case_id": case_id,
                    "reason": "no_match_found",
                    "temporary_matricule": temporary_matricule,
                }
            )
            continue

        if found_matricule == temporary_matricule:
            unchanged.append(
                {
                    "case_id": case_id,
                    "reason": "already_same_matricule",
                    "temporary_matricule": temporary_matricule,
                }
            )
            continue

        temp_student = db.query(Etudiant).filter(Etudiant.matricule == temporary_matricule).first()
        if not temp_student:
            conflicts.append(
                {
                    "case_id": case_id,
                    "reason": "temporary_student_not_found",
                    "temporary_matricule": temporary_matricule,
                    "found_matricule": found_matricule,
                }
            )
            continue

        existing_real = db.query(Etudiant).filter(Etudiant.matricule == found_matricule).first()
        if existing_real and existing_real.id != temp_student.id:
            conflicts.append(
                {
                    "case_id": case_id,
                    "reason": "real_matricule_already_assigned",
                    "temporary_student_id": temp_student.id,
                    "existing_student_id": existing_real.id,
                    "temporary_matricule": temporary_matricule,
                    "found_matricule": found_matricule,
                }
            )
            continue

        update_item = {
            "case_id": case_id,
            "student_id": temp_student.id,
            "temporary_matricule": temporary_matricule,
            "new_matricule": found_matricule,
        }

        if not preview:
            temp_student.matricule = found_matricule
            case["status"] = "resolved"
            case["resolved_at"] = datetime.utcnow().isoformat() + "Z"
            case["resolved_matricule"] = found_matricule
            db.flush()

        updates.append(update_item)

    if not preview and updates:
        _write_pending_cases(cases, pending_file)

    return {
        "preview": preview,
        "total_pending": len(pending_cases),
        "updates_count": len(updates),
        "conflicts_count": len(conflicts),
        "unchanged_count": len(unchanged),
        "updates": updates,
        "conflicts": conflicts,
        "unchanged": unchanged,
    }
