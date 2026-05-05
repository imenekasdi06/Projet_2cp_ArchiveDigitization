from __future__ import annotations

import re
from datetime import datetime
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from src.Database.models import (
    AnneeUniversitaire,
    Etudiant,
    Formation,
    Inscription,
    InscriptionPeriode,
    MatriculeConflictCase,
    PendingMatriculeCase,
    RechercheNameLog,
    Resultat,
    VariationNom,
)


PENDING_MATRICULES_FILE = Path("tmp/pending_matricules.jsonl")
MATRICULE_CONFLICTS_FILE = Path("tmp/matricule_conflicts.jsonl")
PERMANENT_MATRICULE_RE = re.compile(r"^(?P<yy>\d{2})/(?P<rank>\d{4})$")
LEGACY_PERMANENT_MATRICULE_RE = re.compile(r"^00(?P<yy>\d{2})/(?P<rank>\d{4})$")


def _to_iso_z(value: datetime | None) -> str | None:
    if value is None:
        return None
    return value.isoformat().replace("+00:00", "Z")


def _as_uuid(value: Any) -> UUID | None:
    if isinstance(value, UUID):
        return value
    if value is None:
        return None
    raw = str(value).strip()
    if not raw:
        return None
    try:
        return UUID(raw)
    except (TypeError, ValueError):
        return None


def _serialize_pending_case(case: PendingMatriculeCase) -> dict[str, Any]:
    return {
        "case_id": case.case_id,
        "created_at": _to_iso_z(case.created_at),
        "status": case.status,
        "student_id": str(case.student_id) if case.student_id is not None else None,
        "nom": case.nom,
        "prenom": case.prenom,
        "annee_univ": case.annee_univ,
        "generated_matricule": case.generated_matricule,
        "source": case.source or {},
        "alternative_generated_matricules": case.alternative_generated_matricules or [],
        "merged_duplicate_case_ids": case.merged_duplicate_case_ids or [],
        "resolved_matricule": case.resolved_matricule,
        "resolved_at": _to_iso_z(case.resolved_at),
    }


def _serialize_conflict_case(conflict: MatriculeConflictCase) -> dict[str, Any]:
    return {
        "conflict_id": conflict.conflict_id,
        "created_at": _to_iso_z(conflict.created_at),
        "status": conflict.status,
        "reason": conflict.reason,
        "provided_matricule": conflict.provided_matricule,
        "candidate_student_id": str(conflict.candidate_student_id) if conflict.candidate_student_id is not None else None,
        "owner_student_id": str(conflict.owner_student_id) if conflict.owner_student_id is not None else None,
        "candidate_student": conflict.candidate_student_snapshot or {},
        "owner_student": conflict.owner_student_snapshot or {},
        "context": conflict.context or {},
        "resolution": conflict.resolution,
        "resolved_at": _to_iso_z(conflict.resolved_at),
    }


def _normalize_text(value: str | None) -> str:
    if not value:
        return ""
    return re.sub(r"\s+", " ", value).strip().lower()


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


def _normalize_permanent_matricule(value: str | None) -> str:
    cleaned = str(value or "").strip()
    match = LEGACY_PERMANENT_MATRICULE_RE.match(cleaned)
    if not match:
        return cleaned
    return f"{match.group('yy')}/{match.group('rank')}"


def _matricule_variants(value: str | None) -> set[str]:
    cleaned = str(value or "").strip()
    if not cleaned:
        return set()
    normalized = _normalize_permanent_matricule(cleaned)
    variants = {cleaned, normalized}
    match = PERMANENT_MATRICULE_RE.match(normalized)
    if match:
        variants.add(f"00{match.group('yy')}/{match.group('rank')}")
    return {item for item in variants if item}


def _find_matricule_owner(db: Session, matricule: str) -> Etudiant | None:
    candidates = list(_matricule_variants(matricule))
    if not candidates:
        return None
    return db.query(Etudiant).filter(Etudiant.matricule.in_(candidates)).first()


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
    nom_n = _normalize_text(nom)
    prenom_n = _normalize_text(prenom)
    if not nom_n or not prenom_n:
        return None

    query = db.query(Etudiant).filter(
        func.lower(func.trim(Etudiant.nom)) == nom_n,
        func.lower(func.trim(Etudiant.prenom)) == prenom_n,
    )

    if date_naissance:
        query = query.filter(Etudiant.date_naissance == date_naissance)

    return query.order_by(Etudiant.id.asc()).first()


def _next_permanent_matricule(db: Session, *, yy: str) -> str:
    prefix = f"{yy}/"
    rows = db.query(Etudiant.matricule).filter(
        or_(
            Etudiant.matricule.like(f"{prefix}%"),
            Etudiant.matricule.like(f"00{prefix}%"),
        )
    ).all()
    max_rank = 0

    for row in rows:
        value = _normalize_permanent_matricule(row[0])
        match = PERMANENT_MATRICULE_RE.match(value)
        if not match:
            continue
        if match.group("yy") != yy:
            continue
        rank = int(match.group("rank"))
        if rank > max_rank:
            max_rank = rank

    for offset in range(1, 10000):
        candidate = f"{yy}/{max_rank + offset:04d}"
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
    db: Session,
    *,
    nom: str,
    prenom: str,
    generated_matricule: str,
    annee_univ: str | None,
    student_id: UUID | str | None = None,
    source: dict[str, Any] | None = None,
    pending_file: str | Path = PENDING_MATRICULES_FILE,
) -> dict[str, Any]:
    _ = pending_file
    key = _pending_identity_key(nom=nom, prenom=prenom, annee_univ=annee_univ)
    existing_cases = (
        db.query(PendingMatriculeCase)
        .filter(PendingMatriculeCase.status == "pending")
        .order_by(PendingMatriculeCase.id.asc())
        .all()
    )

    for existing in reversed(existing_cases):
        if str(existing.status or "").lower() != "pending":
            continue
        existing_key = _pending_identity_key(
            nom=str(existing.nom or ""),
            prenom=str(existing.prenom or ""),
            annee_univ=str(existing.annee_univ or ""),
        )
        if existing_key != key:
            continue

        changed = False

        if student_id is not None and existing.student_id is None:
            parsed_student_id = _as_uuid(student_id)
            if parsed_student_id is not None:
                existing.student_id = parsed_student_id
                changed = True

        if source and isinstance(source, dict):
            current_source = existing.source if isinstance(existing.source, dict) else {}
            merged_source = {**current_source, **source}
            if merged_source != current_source:
                existing.source = merged_source
                changed = True

        current_generated = str(existing.generated_matricule or "").strip()
        incoming_generated = str(generated_matricule or "").strip()
        if incoming_generated and current_generated and incoming_generated != current_generated:
            aliases = existing.alternative_generated_matricules if isinstance(existing.alternative_generated_matricules, list) else []
            alias_values = {str(item).strip() for item in aliases if str(item).strip()}
            alias_values.add(incoming_generated)
            if current_generated:
                alias_values.discard(current_generated)
            merged_aliases = sorted(alias_values)
            if merged_aliases != aliases:
                existing.alternative_generated_matricules = merged_aliases
                changed = True

        if changed:
            db.flush()
        return _serialize_pending_case(existing)

    record = PendingMatriculeCase(
        case_id=uuid4().hex,
        status="pending",
        student_id=_as_uuid(student_id),
        nom=nom,
        prenom=prenom,
        annee_univ=annee_univ,
        generated_matricule=generated_matricule,
        source=source or {},
    )
    db.add(record)
    db.flush()
    return _serialize_pending_case(record)


def _student_snapshot(student: Etudiant | None) -> dict[str, Any] | None:
    if not student:
        return None
    return {
        "student_id": str(student.id),
        "nom": student.nom,
        "prenom": student.prenom,
        "matricule": student.matricule,
    }


def load_matricule_conflicts(
    db: Session,
    conflicts_file: str | Path = MATRICULE_CONFLICTS_FILE,
) -> list[dict[str, Any]]:
    _ = conflicts_file
    rows = db.query(MatriculeConflictCase).order_by(MatriculeConflictCase.id.asc()).all()
    return [_serialize_conflict_case(item) for item in rows]


def _write_matricule_conflicts(
    rows: list[dict[str, Any]],
    conflicts_file: str | Path = MATRICULE_CONFLICTS_FILE,
) -> None:
    _ = rows
    _ = conflicts_file
    return None


def append_matricule_conflict_case(
    db: Session,
    *,
    candidate_student: Etudiant,
    owner_student: Etudiant,
    provided_matricule: str,
    reason: str,
    context: dict[str, Any] | None = None,
    conflicts_file: str | Path = MATRICULE_CONFLICTS_FILE,
) -> dict[str, Any]:
    _ = conflicts_file
    existing = (
        db.query(MatriculeConflictCase)
        .filter(
            MatriculeConflictCase.status == "open",
            MatriculeConflictCase.provided_matricule == str(provided_matricule or "").strip(),
            MatriculeConflictCase.candidate_student_id == candidate_student.id,
            MatriculeConflictCase.owner_student_id == owner_student.id,
        )
        .first()
    )
    if existing is not None:
        return _serialize_conflict_case(existing)

    record = MatriculeConflictCase(
        conflict_id=uuid4().hex,
        status="open",
        reason=reason,
        provided_matricule=str(provided_matricule or "").strip(),
        candidate_student_id=candidate_student.id,
        owner_student_id=owner_student.id,
        candidate_student_snapshot=_student_snapshot(candidate_student) or {},
        owner_student_snapshot=_student_snapshot(owner_student) or {},
        context=context or {},
        resolution=None,
    )
    db.add(record)
    db.flush()
    return _serialize_conflict_case(record)


def record_same_name_conflicts(
    db: Session,
    *,
    student: Etudiant,
    context: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    if not student or not student.nom or not student.prenom:
        return []

    nom_n = _normalize_text(student.nom)
    prenom_n = _normalize_text(student.prenom)
    if not nom_n or not prenom_n:
        return []

    matches = (
        db.query(Etudiant)
        .filter(
            func.lower(func.trim(Etudiant.nom)) == nom_n,
            func.lower(func.trim(Etudiant.prenom)) == prenom_n,
            Etudiant.id != student.id,
        )
        .all()
    )

    conflicts: list[dict[str, Any]] = []
    for other in matches:
        if not other.matricule or other.matricule == student.matricule:
            continue

        existing = (
            db.query(MatriculeConflictCase)
            .filter(
                MatriculeConflictCase.status == "open",
                MatriculeConflictCase.reason == "same_name_different_matricule",
                or_(
                    (MatriculeConflictCase.candidate_student_id == student.id)
                    & (MatriculeConflictCase.owner_student_id == other.id),
                    (MatriculeConflictCase.candidate_student_id == other.id)
                    & (MatriculeConflictCase.owner_student_id == student.id),
                ),
            )
            .first()
        )
        if existing is not None:
            conflicts.append(_serialize_conflict_case(existing))
            continue

        payload_context = {
            "source": "same_name_check",
            **(context or {}),
            "candidate": _student_snapshot(student),
            "owner": _student_snapshot(other),
        }

        conflict = append_matricule_conflict_case(
            db,
            candidate_student=student,
            owner_student=other,
            provided_matricule=str(student.matricule or "").strip(),
            reason="same_name_different_matricule",
            context=payload_context,
        )
        conflicts.append(conflict)

    return conflicts


def list_matricule_conflicts(
    db: Session,
    *,
    status: str | None = None,
    conflicts_file: str | Path = MATRICULE_CONFLICTS_FILE,
) -> list[dict[str, Any]]:
    _ = conflicts_file
    rows = load_matricule_conflicts(db)
    if not status:
        return rows
    target = str(status).strip().lower()
    return [row for row in rows if str(row.get("status") or "").lower() == target]


def get_matricule_conflict_by_id(
    db: Session,
    conflict_id: str,
    *,
    conflicts_file: str | Path = MATRICULE_CONFLICTS_FILE,
) -> dict[str, Any] | None:
    _ = conflicts_file
    cid = str(conflict_id or "").strip()
    if not cid:
        return None
    row = db.query(MatriculeConflictCase).filter(MatriculeConflictCase.conflict_id == cid).first()
    if row is None:
        return None
    return _serialize_conflict_case(row)


def resolve_matricule_conflict_case(
    db: Session,
    conflict_id: str,
    *,
    resolution: dict[str, Any],
    conflicts_file: str | Path = MATRICULE_CONFLICTS_FILE,
) -> dict[str, Any] | None:
    _ = conflicts_file
    cid = str(conflict_id or "").strip()
    if not cid:
        return None

    row = db.query(MatriculeConflictCase).filter(MatriculeConflictCase.conflict_id == cid).first()
    if row is None:
        return None

    row.status = "resolved"
    row.resolved_at = datetime.utcnow()
    row.resolution = resolution
    db.flush()
    return _serialize_conflict_case(row)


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

    normalized_input = _normalize_permanent_matricule(provided_matricule)
    if normalized_input:
        owner = _find_matricule_owner(db, normalized_input)
        if owner and matched_student and owner.id != matched_student.id:
            conflict = append_matricule_conflict_case(
                db,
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
                "matched_student_id": str(matched_student.id),
                "conflict": conflict,
            }

        return {
            "matricule": normalized_input,
            "source": "provided",
            "needs_review": False,
            "pending_case": None,
            "matched_student_id": str(matched_student.id) if matched_student else (str(owner.id) if owner else None),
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
            "matched_student_id": str(matched_student.id) if matched_student else None,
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
        db,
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
        "matched_student_id": str(matched_student.id) if matched_student else None,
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
            "student_id": str(student.id),
            "old_matricule": temporary_cleaned,
            "new_matricule": temporary_cleaned,
            "changed": False,
            "reason": "already_permanent_or_non_temporary",
        }

    explicit_permanent = _normalize_permanent_matricule(provided_permanent_matricule)
    if explicit_permanent:
        current_owner = _find_matricule_owner(db, explicit_permanent)
        if current_owner and current_owner.id != student.id:
            raise ValueError("provided_permanent_matricule is already assigned to another student")
        new_matricule = explicit_permanent
    else:
        yy = _year_token(annee_univ)
        new_matricule = _next_permanent_matricule(db, yy=yy)

    if new_matricule == temporary_cleaned:
        return {
            "student_id": str(student.id),
            "old_matricule": temporary_cleaned,
            "new_matricule": new_matricule,
            "changed": False,
            "reason": "same_matricule",
        }

    student.matricule = new_matricule
    db.flush()

    return {
        "student_id": str(student.id),
        "old_matricule": temporary_cleaned,
        "new_matricule": new_matricule,
        "changed": True,
    }


def _collect_student_level_year_data(
    db: Session,
    *,
    student_id: UUID | str,
) -> list[dict[str, Any]]:
    student_uuid = _as_uuid(student_id)
    if student_uuid is None:
        raise ValueError("Student id is required")

    inscriptions = (
        db.query(Inscription)
        .join(Formation, Formation.id == Inscription.formation_id)
        .join(AnneeUniversitaire, AnneeUniversitaire.id == Formation.annee_univ_id)
        .filter(Inscription.etudiant_id == student_uuid)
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
                "inscription_id": str(inscription.id),
                "level": int(level) if level is not None else None,
                "start_year": int(start_year) if start_year is not None else None,
                "end_year": int(end_year) if end_year is not None else None,
            }
        )

    return rows


def maybe_generate_permanent_matricule(db: Session, *, student_id: UUID | str) -> dict[str, Any]:
    student_uuid = _as_uuid(student_id)
    if student_uuid is None:
        raise ValueError("Student id is required")

    student = db.query(Etudiant).filter(Etudiant.id == student_uuid).first()
    if not student:
        raise ValueError("Student not found")

    if not _is_temporary_matricule(student.matricule):
        return {
            "changed": False,
            "student_id": str(student.id),
            "reason": "student_not_temporary",
            "matricule": student.matricule,
        }

    level_rows = _collect_student_level_year_data(db, student_id=student_id)
    levels = {row.get("level") for row in level_rows if row.get("level") is not None}
    required_levels = {1, 2, 3, 4}
    if not required_levels.issubset(levels):
        return {
            "changed": False,
            "student_id": str(student.id),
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
            "student_id": str(student.id),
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
        "student_id": str(student.id),
        "old_matricule": old_matricule,
        "new_matricule": new_matricule,
        "yy": yy,
        "first_level_year": first_year,
        "reason": "generated_after_four_levels",
    }


def apply_provided_matricule(
    db: Session,
    *,
    student_id: UUID | str,
    provided_matricule: str,
    context: dict[str, Any] | None = None,
) -> dict[str, Any]:
    student_uuid = _as_uuid(student_id)
    if student_uuid is None:
        raise ValueError("Student id is required")

    student = db.query(Etudiant).filter(Etudiant.id == student_uuid).first()
    if not student:
        raise ValueError("Student not found")

    value = _normalize_permanent_matricule(provided_matricule)
    if not value:
        return {
            "changed": False,
            "student_id": str(student.id),
            "reason": "empty_provided_matricule",
            "matricule": student.matricule,
            "conflict": None,
        }

    owner = _find_matricule_owner(db, value)
    if owner and owner.id != student.id:
        conflict = append_matricule_conflict_case(
            db,
            candidate_student=student,
            owner_student=owner,
            provided_matricule=value,
            reason="provided_matricule_already_assigned",
            context=context or {},
        )
        return {
            "changed": False,
            "student_id": str(student.id),
            "reason": "conflict",
            "matricule": student.matricule,
            "conflict": conflict,
        }

    if student.matricule == value:
        return {
            "changed": False,
            "student_id": str(student.id),
            "reason": "already_set",
            "matricule": student.matricule,
            "conflict": None,
        }

    old_matricule = student.matricule
    student.matricule = value
    db.flush()
    return {
        "changed": True,
        "student_id": str(student.id),
        "old_matricule": old_matricule,
        "new_matricule": value,
        "reason": "provided_matricule_applied",
        "conflict": None,
    }


def apply_matricule_lifecycle_rules(
    db: Session,
    *,
    student_id: UUID | str,
    provided_matricule: str | None,
    context: dict[str, Any] | None = None,
) -> dict[str, Any]:
    provided = _normalize_permanent_matricule(provided_matricule)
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
    student_id: UUID | str,
    selected_matricule: str,
) -> dict[str, Any]:
    student_uuid = _as_uuid(student_id)
    if student_uuid is None:
        raise ValueError("Student id is required")

    student = db.query(Etudiant).filter(Etudiant.id == student_uuid).first()
    if not student:
        raise ValueError("Student not found")

    matricule = _normalize_permanent_matricule(selected_matricule)
    if not matricule:
        raise ValueError("selected_matricule is required")

    owner = _find_matricule_owner(db, matricule)
    if owner and owner.id != student.id:
        raise ValueError("Selected matricule is already assigned to another student")

    old_matricule = student.matricule
    student.matricule = matricule
    db.flush()
    return {
        "student_id": str(student.id),
        "old_matricule": old_matricule,
        "new_matricule": matricule,
        "changed": old_matricule != matricule,
    }


def merge_students(
    db: Session,
    *,
    source_student_id: UUID | str,
    target_student_id: UUID | str,
) -> dict[str, Any]:
    source_uuid = _as_uuid(source_student_id)
    target_uuid = _as_uuid(target_student_id)
    if source_uuid is None or target_uuid is None:
        raise ValueError("source_student_id and target_student_id are required")
    if source_uuid == target_uuid:
        raise ValueError("source_student_id and target_student_id must be different")

    source = db.query(Etudiant).filter(Etudiant.id == source_uuid).first()
    target = db.query(Etudiant).filter(Etudiant.id == target_uuid).first()
    if not source or not target:
        raise ValueError("Source or target student not found")

    moved_inscriptions = 0
    merged_inscriptions = 0
    moved_periods = 0
    merged_periods = 0
    moved_resultats = 0
    merged_resultats = 0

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

            db.delete(source_period)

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

    db.delete(source)
    db.flush()

    return {
        "source_student_id": str(source_uuid),
        "target_student_id": str(target_uuid),
        "moved_inscriptions": moved_inscriptions,
        "merged_inscriptions": merged_inscriptions,
        "moved_periods": moved_periods,
        "merged_periods": merged_periods,
        "moved_resultats": moved_resultats,
        "merged_resultats": merged_resultats,
    }


def load_pending_matricule_cases(
    db: Session,
    pending_file: str | Path = PENDING_MATRICULES_FILE,
) -> list[dict[str, Any]]:
    _ = pending_file
    cases = db.query(PendingMatriculeCase).order_by(PendingMatriculeCase.id.asc()).all()
    return [_serialize_pending_case(case) for case in cases]


def check_pending_cases_against_database(
    db: Session,
    pending_file: str | Path = PENDING_MATRICULES_FILE,
) -> dict[str, Any]:
    cases = load_pending_matricule_cases(db, pending_file)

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
    _ = cases
    _ = pending_file
    return None


def apply_pending_matricule_reconciliation(
    db: Session,
    *,
    preview: bool = True,
    pending_file: str | Path = PENDING_MATRICULES_FILE,
) -> dict[str, Any]:
    cases = load_pending_matricule_cases(db, pending_file)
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
                    "temporary_student_id": str(temp_student.id),
                    "existing_student_id": str(existing_real.id),
                    "temporary_matricule": temporary_matricule,
                    "found_matricule": found_matricule,
                }
            )
            continue

        update_item = {
            "case_id": case_id,
            "student_id": str(temp_student.id),
            "temporary_matricule": temporary_matricule,
            "new_matricule": found_matricule,
        }

        if not preview:
            temp_student.matricule = found_matricule
            case["status"] = "resolved"
            case["resolved_at"] = datetime.utcnow().isoformat() + "Z"
            case["resolved_matricule"] = found_matricule
            db_case = db.query(PendingMatriculeCase).filter(PendingMatriculeCase.case_id == case_id).first()
            if db_case is not None:
                db_case.status = "resolved"
                db_case.resolved_at = datetime.utcnow()
                db_case.resolved_matricule = found_matricule
            db.flush()

        updates.append(update_item)

    if not preview and updates:
        db.flush()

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
