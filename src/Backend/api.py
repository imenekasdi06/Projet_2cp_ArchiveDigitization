from __future__ import annotations

import asyncio
import json
import logging
import math
import os
import re
import shutil
import threading
import unicodedata
from collections import defaultdict
from datetime import datetime
from datetime import date
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

from fastapi import Body, FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import RedirectResponse, Response, FileResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy.exc import IntegrityError
from sqlalchemy import MetaData, Table, and_, delete as sa_delete, func, inspect, text, or_
from sqlalchemy.orm import selectinload

from src.Backend.extraction_service import ExtractionCancelledError, extract_pdf_with_page_mapping_async
from src.Backend.ocr_privacy import build_public_completed_record, build_public_extraction_payload
from src.Database.models import (
    AnneeUniversitaire,
    Etudiant,
    Formation,
    Groupe,
    Inscription,
    InscriptionPeriode,
    Matiere,
    Module,
    PeriodeProgramme,
    Programme,
    Resultat,
)
from src.services.database import engine, get_session, init_database
from src.services.fuzzy_name_service import (
    apply_student_search_keys,
    rebuild_student_search_keys,
    register_selected_suggestion,
    suggest_student_candidates,
)
from src.services.matricule_service import (
    apply_matricule_lifecycle_rules,
    apply_pending_matricule_reconciliation,
    check_pending_cases_against_database,
    choose_student_matricule,
    get_matricule_conflict_by_id,
    list_matricule_conflicts,
    merge_students,
    record_same_name_conflicts,
    resolve_matricule_conflict_case,
    resolve_student_matricule,
)
from src.services.excel_export_service import (
    export_decision_moyenne_annuelle_excel,
    export_etudiants_excel,
    export_matieres_excel,
    export_moyenne_semestrielle_s1_excel,
    export_moyenne_semestrielle_s2_excel,
    export_notes_s1_excel,
    export_notes_s2_excel,
)
from src.services.student_report_service import build_student_report_docx, build_student_report_pdf
from src.services.validation_db_integration import persist_validation_record, purge_validation_record


PROJECT_ROOT = Path(__file__).resolve().parents[2]
UPLOAD_ROOT = PROJECT_ROOT / "tmp" / "uploads"
EXTRACTION_ROOT = PROJECT_ROOT / "tmp" / "extractions"
COMPLETED_EXTRACTIONS_ROOT = PROJECT_ROOT / "tmp" / "completed_extractions"


def _resolve_frontend_root() -> Path | None:
    candidates = [
        PROJECT_ROOT / "Front",
        PROJECT_ROOT / "Frontend",
    ]
    for candidate in candidates:
        if candidate.exists() and candidate.is_dir():
            return candidate
    return None


FRONTEND_ROOT = _resolve_frontend_root()
EXTRACTION_STALE_SECONDS = int(os.getenv("EXTRACTION_STALE_SECONDS", "43200"))

logger = logging.getLogger(__name__)

EXTRACTION_PROGRESS_STATE: dict[str, dict[str, Any]] = {}
EXTRACTION_CANCEL_FLAGS: dict[str, threading.Event] = {}
EXTRACTION_REQUEST_TIMEOUT_SECONDS = int(os.getenv("EXTRACTION_REQUEST_TIMEOUT_SECONDS", "400"))


app = FastAPI(title="Archive Digitization API", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
async def on_startup() -> None:
    init_database()


@app.get("/", include_in_schema=False)
async def root_redirect() -> RedirectResponse:
    return RedirectResponse(url="/Html/Dashboard.html")


@app.get("/health")
async def health_check() -> dict[str, str]:
    return {"status": "ok"}


def _normalize_decision(value: str | None) -> str:
    return str(value or "").strip().lower()


_MALE_FIRST_NAMES = {
    "mohamed", "mohammed", "ahmed", "amine", "karim", "youssef", "yacine", "ilyes", "islam",
    "abdelkader", "abdelkrim", "sofiane", "samir", "nassim", "mehdi", "hicham", "bilal", "walid",
    "rami", "riadh", "mustapha", "hamza", "hakim", "anis", "omar", "farid", "khaled", "fouad",
    "nabil", "said", "rachid", "adel", "mounir", "brahim", "amin", "aymen", "ismail",
}
_FEMALE_FIRST_NAMES = {
    "fatima", "fatma", "khadidja", "khadija", "aicha", "amal", "asma", "asmaa", "samira",
    "sabrina", "sarah", "selma", "lina", "linaa", "yasmine", "yasmina", "iman", "imane",
    "nour", "noura", "hanane", "hanna", "nadia", "sonia", "soumeya", "soumaya", "zineb",
    "malak", "meriem", "meryem", "rania", "dhia", "chaima", "chahinez", "ikram", "lamia",
}


def _normalize_token(value: str | None) -> str:
    token = str(value or "").strip().lower()
    if not token:
        return ""
    token = unicodedata.normalize("NFKD", token)
    token = "".join(ch for ch in token if not unicodedata.combining(ch))
    token = re.sub(r"[^a-z]", "", token)
    return token


def _infer_gender_from_first_name(first_name: str | None) -> str | None:
    token = _normalize_token(first_name)
    if not token:
        return None
    if token in _MALE_FIRST_NAMES:
        return "M"
    if token in _FEMALE_FIRST_NAMES:
        return "F"
    return None


def _resolve_gender_code(student: Etudiant) -> str:
    raw = str(student.sexe or "").strip().upper()
    if raw in {"M", "F"}:
        return raw
    inferred = _infer_gender_from_first_name(student.prenom)
    return inferred or "Autre"


def _extract_specialization(programme_code: str | None) -> str:
    code = str(programme_code or "").strip()
    if not code:
        return "N/A"

    specialization = re.sub(r"^\d+\s*[-_ ]*", "", code)
    specialization = specialization.strip()
    return specialization or code


def _compute_graduation_year_from_admitted_end_years(admitted_end_years: list[int]) -> str:
    admitted_unique = sorted(set(int(value) for value in admitted_end_years if value is not None))
    if len(admitted_unique) >= 5:
        return str(admitted_unique[4])
    if len(admitted_unique) == 4:
        return str(admitted_unique[3])
    return "N/A"


def _build_students_main_row(student: Etudiant) -> dict[str, Any]:
    valid_inscriptions: list[Inscription] = []
    for inscription in student.inscriptions or []:
        formation = inscription.formation
        if formation is None:
            continue
        annee_univ = formation.annee_universitaire
        if annee_univ is None:
            continue
        valid_inscriptions.append(inscription)

    valid_inscriptions.sort(
        key=lambda item: (
            item.formation.annee_universitaire.date_fin or date.min,
            str(item.id or ""),
        )
    )

    specialization = "N/A"
    formation_label = "N/A"
    graduation = "N/A"
    jury_decision = "N/A"
    group_code = "N/A"

    if valid_inscriptions:
        last_inscription = valid_inscriptions[-1]
        last_formation = last_inscription.formation
        last_programme = last_formation.programme if last_formation else None

        specialization = _extract_specialization(last_programme.code if last_programme else None)

        start_years: list[int] = []
        end_years: list[int] = []
        admitted_end_years: list[int] = []

        for inscription in valid_inscriptions:
            annee_univ: AnneeUniversitaire = inscription.formation.annee_universitaire
            if annee_univ.date_debut:
                start_years.append(int(annee_univ.date_debut.year))
            if annee_univ.date_fin:
                end_year = int(annee_univ.date_fin.year)
                end_years.append(end_year)
                if _normalize_decision(inscription.decisionJury) == "admis":
                    admitted_end_years.append(end_year)

        if start_years and end_years:
            formation_label = f"{specialization} {min(start_years)}-{max(end_years)}"

        graduation = _compute_graduation_year_from_admitted_end_years(admitted_end_years)

        jury_decision = str(last_inscription.decisionJury or "").strip() or "N/A"
        group_code = str(last_inscription.groupe.code if last_inscription.groupe else "").strip() or "N/A"

    return {
        "student_id": str(student.id),
        "matricule": student.matricule,
        "last_name": student.nom,
        "first_name": student.prenom,
        "diploma": "Ingenieur",
        "specialization": specialization,
        "formation": formation_label,
        "group": group_code,
        "graduation": graduation,
        "jury_decision": jury_decision,
    }


def _latest_valid_inscription(student: Etudiant) -> Inscription | None:
    valid_inscriptions: list[Inscription] = []
    for inscription in student.inscriptions or []:
        formation = inscription.formation
        if formation is None or formation.annee_universitaire is None:
            continue
        valid_inscriptions.append(inscription)

    if not valid_inscriptions:
        return None

    valid_inscriptions.sort(
        key=lambda item: (
            item.formation.annee_universitaire.date_fin or date.min,
            str(item.id or ""),
        )
    )
    return valid_inscriptions[-1]


def _is_admitted(decision: str | None) -> bool:
    normalized = _normalize_decision(decision)
    return normalized in {"admis", "admitted", "graduate"}


def _format_academic_year(annee_univ: AnneeUniversitaire | None) -> str:
    if not annee_univ:
        return "N/A"

    if annee_univ.date_debut and annee_univ.date_fin:
        return f"{annee_univ.date_debut.year}-{annee_univ.date_fin.year}"

    label = str(annee_univ.annee or "").strip()
    return label or "N/A"


def _normalize_text_for_match(value: str | None) -> str:
    raw = str(value or "").strip().lower()
    if not raw:
        return ""
    normalized = unicodedata.normalize("NFKD", raw)
    return "".join(ch for ch in normalized if not unicodedata.combining(ch))


def _extract_level_from_inscription(inscription: Inscription) -> int | None:
    if inscription.niveau is not None:
        try:
            return int(inscription.niveau)
        except (TypeError, ValueError):
            return None

    formation = inscription.formation
    annee_univ = formation.annee_universitaire if formation else None
    if annee_univ is None:
        return None

    label = str(annee_univ.annee or "").strip()
    match = re.search(r"(\d+)", label)
    if match:
        try:
            return int(match.group(1))
        except (TypeError, ValueError):
            return None
    return None


def _build_student_profile(student: Etudiant, academic_year: str | None = None) -> dict[str, Any]:
    valid_inscriptions: list[Inscription] = []
    for inscription in student.inscriptions or []:
        formation = inscription.formation
        if formation is None or formation.annee_universitaire is None:
            continue
        valid_inscriptions.append(inscription)

    valid_inscriptions.sort(
        key=lambda item: (
            item.formation.annee_universitaire.date_fin or date.min,
            str(item.id or ""),
        )
    )

    graduate_year_candidates: list[int] = []
    year_candidates: list[dict[str, Any]] = []
    selected_by_year: dict[str, Inscription] = {}

    for inscription in valid_inscriptions:
        annee_univ = inscription.formation.annee_universitaire
        year_label = _format_academic_year(annee_univ)

        sort_start = int(annee_univ.date_debut.year) if annee_univ.date_debut else -1
        sort_end = int(annee_univ.date_fin.year) if annee_univ.date_fin else -1

        year_candidates.append(
            {
                "label": year_label,
                "sort_start": sort_start,
                "sort_end": sort_end,
            }
        )
        selected_by_year[year_label] = inscription

        decision_norm = _normalize_text_for_match(inscription.decisionJury)
        level = _extract_level_from_inscription(inscription)

        graduate_year = None
        if annee_univ.date_fin:
            graduate_year = int(annee_univ.date_fin.year)
        elif annee_univ.date_debut:
            graduate_year = int(annee_univ.date_debut.year)
        else:
            match = re.search(r"(\d{4})", year_label)
            if match:
                graduate_year = int(match.group(1))

        if graduate_year is not None:
            if "diplome" in decision_norm:
                graduate_year_candidates.append(graduate_year)
            elif level == 4 and "admis" in decision_norm:
                graduate_year_candidates.append(graduate_year)

    seen_years: set[str] = set()
    sorted_years = sorted(
        year_candidates,
        key=lambda item: (int(item["sort_start"]), int(item["sort_end"]), str(item["label"])),
    )
    academic_years: list[str] = []
    for item in sorted_years:
        label = str(item["label"])
        if label in seen_years:
            continue
        seen_years.add(label)
        academic_years.append(label)

    selected_year: str | None = None
    requested_year = str(academic_year or "").strip()
    if requested_year and requested_year in selected_by_year:
        selected_year = requested_year
    elif academic_years:
        selected_year = academic_years[-1]

    selected_inscription = selected_by_year.get(selected_year) if selected_year else None

    specialization = "N/A"
    group_code = "N/A"
    jury_decision = "N/A"
    yearly_average: float | None = None
    yearly_rank: int | None = None
    note_de_stage: float | None = None
    retake = False
    selected_level = "N/A"
    periods: list[dict[str, Any]] = []

    if selected_inscription:
        formation = selected_inscription.formation
        programme = formation.programme if formation else None
        annee_univ = formation.annee_universitaire if formation else None

        specialization = _extract_specialization(programme.code if programme else None)
        group_code = str(selected_inscription.groupe.code if selected_inscription.groupe else "").strip() or "N/A"
        jury_decision = str(selected_inscription.decisionJury or "").strip() or "N/A"
        yearly_average = float(selected_inscription.moy) if selected_inscription.moy is not None else None
        yearly_rank = int(selected_inscription.rang) if selected_inscription.rang is not None else None
        note_de_stage = float(selected_inscription.note_de_stage) if hasattr(selected_inscription, 'note_de_stage') and selected_inscription.note_de_stage is not None else None
        retake = bool(selected_inscription.rattrapage)
        selected_level = str(annee_univ.annee if annee_univ else "").strip() or "N/A"

        for inscription_periode in selected_inscription.periodes or []:
            periode = inscription_periode.periode_programme
            period_label = str(periode.libelle if periode else "N/A").strip() or "N/A"
            period_order = int(periode.ordre if periode and periode.ordre is not None else 999)

            modules: list[dict[str, Any]] = []
            for result in inscription_periode.resultats or []:
                module = result.module
                matiere = module.matiere if module else None

                final_score = float(result.moy) if result.moy is not None else None
                if final_score is None:
                    status = "N/A"
                    status_code = "unknown"
                elif final_score >= 10:
                    status = "Validated"
                    status_code = "validated"
                else:
                    status = "Failed"
                    status_code = "failed"

                modules.append(
                    {
                        "module": str(matiere.code if matiere else "N/A").strip() or "N/A",
                        "subject": str(matiere.title if matiere else "N/A").strip() or "N/A",
                        "coef": float(matiere.coefficient) if matiere and matiere.coefficient is not None else None,
                        "final": final_score,
                        "status": status,
                        "status_code": status_code,
                    }
                )

            modules.sort(key=lambda item: (str(item["module"]), str(item["subject"])))

            periods.append(
                {
                    "label": period_label,
                    "order": period_order,
                    "average": float(inscription_periode.moy) if inscription_periode.moy is not None else None,
                    "modules": modules,
                }
            )

    periods.sort(key=lambda item: (int(item["order"]), str(item["label"])))

    graduation_year = str(max(graduate_year_candidates)) if graduate_year_candidates else "N/A"
    graduation_status = "Graduated" if graduate_year_candidates else "Not Graduated"

    # Derive semester averages for legacy template keys
    moyenne_s1 = None
    moyenne_s2 = None
    for p in periods:
        lbl = str(p.get("label") or "").strip().lower()
        if "1" in lbl or lbl.startswith("s1"):
            moyenne_s1 = float(p.get("average")) if p.get("average") is not None else None
        if "2" in lbl or lbl.startswith("s2"):
            moyenne_s2 = float(p.get("average")) if p.get("average") is not None else None

    return {
        "student_id": str(student.id),
        "matricule": student.matricule,
        "last_name": student.nom,
        "first_name": student.prenom,
        "diploma": "Ingenieur en Informatique",
        "specialization": specialization,
        "academic_years": academic_years,
        "selected_academic_year": selected_year,
        "selected_level": selected_level,
        "formation_line": f"Formation: {specialization} - Group {group_code}",
        "group": group_code,
        "jury_decision": jury_decision,
        "yearly_average": yearly_average,
        "yearly_rank": yearly_rank,
        # Backwards-compatible summary keys expected by the DOCX template
        "moyenne_s1": moyenne_s1,
        "moyenne_s2": moyenne_s2,
        "moyenne_general": yearly_average,
        "rank_s1": None,
        "rank_s2": None,
        "rank_general": yearly_rank,
        "note_de_stage": note_de_stage,
        "retake": retake,
        "periods": periods,
        "overall_result": f"Ingenieur en Informatique - {specialization}",
        "graduation_status": graduation_status,
        "graduation_year": graduation_year,
    }


@app.get("/favicon.ico", include_in_schema=False)
async def favicon() -> Response:
    return Response(status_code=204)


def _parse_date(value: str | None) -> date | None:
    if not value:
        return None
    return datetime.strptime(value, "%Y-%m-%d").date()


def _parse_uuid(value: Any) -> UUID | None:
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


def _db_writes_enabled() -> bool:
    raw = os.getenv("ALLOW_DB_WRITES", "true").strip().lower()
    return raw in {"1", "true", "yes", "on"}


def _as_bool(value: Any) -> bool:
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return bool(value)
    if value is None:
        return False
    return str(value).strip().lower() in {"1", "true", "yes", "on", "doctorat", "doctoral"}


_PERMANENT_MATRICULE_RE = re.compile(r"^(?:00)?(?P<yy>\d{2})/(?P<rank>\d{4})$")


def _next_available_permanent_matricule(db, *, yy: str) -> str:
    prefix = f"{yy}/"
    legacy_prefix = f"00{yy}/"
    rows = db.query(Etudiant.matricule).filter(
        or_(
            Etudiant.matricule.like(f"{prefix}%"),
            Etudiant.matricule.like(f"{legacy_prefix}%"),
        )
    ).all()
    max_rank = 0

    for row in rows:
        value = str(row[0] or "").strip()
        match = _PERMANENT_MATRICULE_RE.match(value)
        if not match:
            continue
        if match.group("yy") != yy:
            continue
        rank = int(match.group("rank"))
        if rank > max_rank:
            max_rank = rank

    for offset in range(1, 10000):
        rank = max_rank + offset
        candidate = f"{yy}/{rank:04d}"
        legacy = f"00{yy}/{rank:04d}"
        exists = db.query(Etudiant.id).filter(or_(Etudiant.matricule == candidate, Etudiant.matricule == legacy)).first()
        if exists is None:
            return candidate

    raise RuntimeError("Failed to allocate unique permanent matricule")


def _serialize_programme(programme: Programme) -> dict[str, Any]:
    return {
        "id": str(programme.id),
        "code": programme.code,
        "title": programme.titre,
        "doctorat": bool(programme.doctorat),
        "diploma_label": "Doctorat" if bool(programme.doctorat) else "Ingenieur",
        "formations_count": len(programme.formations or []),
        "periods_count": len(programme.periodes or []),
        "created_at": programme.created_at.isoformat() if programme.created_at else None,
        "updated_at": programme.updated_at.isoformat() if programme.updated_at else None,
    }


def _serialize_matiere(matiere: Matiere) -> dict[str, Any]:
    modules = list(matiere.modules or [])
    ordered_periods = sorted(
        {
            str(module.periode.libelle).strip()
            for module in modules
            if module.periode and str(module.periode.libelle or "").strip()
        }
    )
    return {
        "id": str(matiere.id),
        "code": matiere.code,
        "title": matiere.title,
        "coefficient": float(matiere.coefficient),
        "module_count": len(modules),
        "periods": ordered_periods,
        "periods_label": ", ".join(ordered_periods) if ordered_periods else "Non assignee",
        "created_at": matiere.created_at.isoformat() if matiere.created_at else None,
        "updated_at": matiere.updated_at.isoformat() if matiere.updated_at else None,
    }


def _quote_identifier(identifier: str) -> str:
    return '"' + str(identifier).replace('"', '""') + '"'


def _serialize_db_value(value: Any) -> Any:
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, (bytes, bytearray, memoryview)):
        return bytes(value).hex()
    return value


def _build_processing_progress(extraction: dict | None) -> dict:
    if not extraction:
        return {
            "processed_pages": 0,
            "failed_pages": 0,
            "total_pages": 0,
            "processed_percentage": 0.0,
            "message": "0% pages processed (0/0)",
        }

    total_pages = int(extraction.get("total_pages", 0) or 0)
    processed_pages = int(extraction.get("ok_pages", 0) or 0)
    failed_pages = int(extraction.get("failed_pages", 0) or 0)
    completed_pages = processed_pages + failed_pages

    percentage = 0.0 if total_pages == 0 else round((completed_pages / total_pages) * 100, 2)
    display_percent = int(round(percentage))

    return {
        "processed_pages": processed_pages,
        "failed_pages": failed_pages,
        "total_pages": total_pages,
        "processed_percentage": percentage,
        "message": f"{display_percent}% pages processed ({processed_pages}/{total_pages})",
    }


def _build_batch_processing_progress(results: list[dict]) -> dict:
    total_pages = 0
    processed_pages = 0
    failed_pages = 0

    for item in results:
        progress = item.get("processing_progress") or {}
        total_pages += int(progress.get("total_pages", 0) or 0)
        processed_pages += int(progress.get("processed_pages", 0) or 0)
        failed_pages += int(progress.get("failed_pages", 0) or 0)

    completed_pages = processed_pages + failed_pages
    percentage = 0.0 if total_pages == 0 else round((completed_pages / total_pages) * 100, 2)
    display_percent = int(round(percentage))

    return {
        "processed_pages": processed_pages,
        "failed_pages": failed_pages,
        "total_pages": total_pages,
        "processed_percentage": percentage,
        "message": f"{display_percent}% pages processed ({processed_pages}/{total_pages})",
    }


def _upsert_operation_progress(operation_id: str, patch: dict[str, Any]) -> dict[str, Any]:
    existing = EXTRACTION_PROGRESS_STATE.get(operation_id, {"operation_id": operation_id})
    if "started_at" not in existing:
        existing["started_at"] = datetime.now().isoformat(timespec="seconds")
    existing.update(patch)

    total_pages = int(existing.get("total_pages", 0) or 0)
    processed_pages = int(existing.get("processed_pages", 0) or 0)
    failed_pages = int(existing.get("failed_pages", 0) or 0)
    completed_pages = processed_pages + failed_pages
    percentage = 0.0 if total_pages == 0 else round((completed_pages / total_pages) * 100, 2)

    existing["processed_percentage"] = percentage
    existing["message"] = f"{int(round(percentage))}% pages processed ({processed_pages}/{total_pages})"
    existing["updated_at"] = datetime.now().isoformat(timespec="seconds")

    EXTRACTION_PROGRESS_STATE[operation_id] = existing
    if _is_terminal_status(existing.get("status")):
        EXTRACTION_CANCEL_FLAGS.pop(operation_id, None)
    return existing


def _make_progress_callback(operation_id: str):
    def _callback(progress: dict[str, Any]) -> None:
        current = EXTRACTION_PROGRESS_STATE.get(operation_id) or {}
        current_status = str(current.get("status") or "").strip().lower()
        if _is_terminal_status(current_status):
            return
        _upsert_operation_progress(operation_id, progress)

    return _callback


def _is_terminal_status(status: str | None) -> bool:
    return status in {"ok", "failed", "completed", "cancelled", "canceled"}


def _should_persist_completed_result(status: str | None) -> bool:
    return status in {"ok", "failed", "cancelled", "canceled"}


def _get_cancel_event(operation_id: str) -> threading.Event:
    event = EXTRACTION_CANCEL_FLAGS.get(operation_id)
    if event is None:
        event = threading.Event()
        EXTRACTION_CANCEL_FLAGS[operation_id] = event
    return event


def _cancel_requested(operation_id: str) -> bool:
    event = EXTRACTION_CANCEL_FLAGS.get(operation_id)
    return bool(event and event.is_set())


def _iso_to_timestamp(value: str | None) -> float | None:
    if not value:
        return None
    try:
        return datetime.fromisoformat(str(value)).timestamp()
    except Exception:
        return None


def _find_extraction_payload_for_saved_pdf(saved_pdf: Path, min_mtime: float | None = None) -> dict | None:
    stem = saved_pdf.stem
    candidates = sorted(
        EXTRACTION_ROOT.glob(f"{stem}_*/extraction_result.json"),
        key=lambda p: p.stat().st_mtime,
        reverse=True,
    )

    for path in candidates[:20]:
        if min_mtime is not None:
            try:
                if path.stat().st_mtime < min_mtime:
                    continue
            except Exception:
                continue
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
            if Path(payload.get("file_path", "")).resolve() == saved_pdf.resolve():
                return payload
        except Exception:
            continue

    return None


def _find_latest_pages_dir_for_saved_pdf(saved_pdf: Path) -> Path | None:
    stem = saved_pdf.stem
    candidates = sorted(
        EXTRACTION_ROOT.glob(f"{stem}_*/pages"),
        key=lambda p: p.stat().st_mtime,
        reverse=True,
    )

    for path in candidates[:20]:
        if path.exists() and path.is_dir():
            return path

    return None


def _list_page_images(pages_dir: Path | None) -> list[Path]:
    if pages_dir is None or not pages_dir.exists() or not pages_dir.is_dir():
        return []
    return sorted(
        [path for path in pages_dir.glob("page_*.png") if path.is_file()],
        key=lambda p: p.name,
    )


def _expand_page_results(
    extraction: dict | None,
    saved_pdf: Path,
    item_error: str | None,
) -> tuple[list[dict[str, Any]], int, int, int]:
    extraction = extraction or {}
    pages_dir_value = extraction.get("pages_dir")
    pages_dir = Path(pages_dir_value) if pages_dir_value else None
    if pages_dir is None:
        pages_dir = _find_latest_pages_dir_for_saved_pdf(saved_pdf)

    page_images = _list_page_images(pages_dir)
    total_pages = max(int(extraction.get("total_pages", 0) or 0), len(page_images))

    page_results = extraction.get("pages") or []
    by_number: dict[int, dict[str, Any]] = {}
    for item in page_results:
        page_number = int(item.get("page_number", 0) or 0)
        if page_number <= 0:
            continue
        by_number[page_number] = item

    expanded: list[dict[str, Any]] = []
    for page_number in range(1, total_pages + 1):
        existing = by_number.get(page_number)
        if existing is not None:
            image_path = existing.get("image_path")
            if not image_path and pages_dir is not None:
                candidate = pages_dir / f"page_{page_number:04d}.png"
                if candidate.exists():
                    existing = dict(existing)
                    existing["image_path"] = str(candidate)
            expanded.append(existing)
            continue

        image_path = None
        if pages_dir is not None:
            candidate = pages_dir / f"page_{page_number:04d}.png"
            if candidate.exists():
                image_path = str(candidate)

        expanded.append(
            {
                "page_number": page_number,
                "status": "missing",
                "image_path": image_path,
                "result": None,
                "error": item_error or "Page was not processed; please enter data manually.",
            }
        )

    ok_count = sum(1 for item in expanded if str(item.get("status") or "").lower() == "ok")
    failed_count = len(expanded) - ok_count
    return expanded, total_pages, ok_count, failed_count


def _simple_student_suggestions(
    db,
    *,
    nom: str,
    prenom: str,
    matricule: str | None,
    limit: int,
) -> dict:
    q = db.query(Etudiant.id, Etudiant.nom, Etudiant.prenom, Etudiant.matricule)

    filters = []
    if nom:
        filters.append(func.lower(Etudiant.nom).like(f"%{nom.lower()}%"))
    if prenom:
        filters.append(func.lower(Etudiant.prenom).like(f"%{prenom.lower()}%"))
    if matricule:
        filters.append(func.lower(Etudiant.matricule).like(f"%{matricule.lower()}%"))

    if filters:
        from sqlalchemy import or_
        q = q.filter(or_(*filters))

    rows = q.order_by(Etudiant.nom.asc(), Etudiant.prenom.asc()).limit(max(1, min(limit, 20))).all()
    suggestions = [
        {
            "student_id": str(row.id),
            "full_name": f"{row.nom} {row.prenom}".strip(),
            "nom": row.nom,
            "prenom": row.prenom,
            "matricule": row.matricule,
            "score": 0.0,
            "reasons": ["fallback simple search"],
        }
        for row in rows
    ]

    return {
        "query": {
            "nom": nom,
            "prenom": prenom,
            "matricule": matricule,
        },
        "total_candidates_considered": len(suggestions),
        "suggestions": suggestions,
        "mode": "fallback",
    }


def _build_result_from_extraction_payload(saved_pdf: Path, extraction: dict) -> dict:
    public_extraction = build_public_extraction_payload(extraction)
    progress = _build_processing_progress(public_extraction)
    return {
        "upload": {
            "original_filename": saved_pdf.name,
            "saved_path": str(saved_pdf),
            "bytes": int(saved_pdf.stat().st_size if saved_pdf.exists() else 0),
        },
        "status": "ok",
        "extraction": public_extraction,
        "processing_progress": progress,
        "error": None,
    }


def _build_result_from_completed_record(saved_pdf: Path, record: dict) -> dict:
    extraction = {
        "file_path": str(saved_pdf),
        "total_pages": int(record.get("total_pages", 0) or 0),
        "ok_pages": int(record.get("ok_pages", 0) or 0),
        "failed_pages": int(record.get("failed_pages", 0) or 0),
        "privacy_mode": record.get("privacy_mode") or "none",
        "anonymized_student_count": int(record.get("anonymized_student_count", 0) or 0),
        "pages": record.get("pages") or [],
    }
    public_extraction = build_public_extraction_payload(extraction)
    progress = _build_processing_progress(public_extraction)

    return {
        "upload": {
            "original_filename": saved_pdf.name,
            "saved_path": str(saved_pdf),
            "bytes": int(saved_pdf.stat().st_size if saved_pdf.exists() else 0),
        },
        "status": "ok",
        "extraction": public_extraction,
        "processing_progress": progress,
        "error": None,
    }


def _build_public_result_item(item: dict[str, Any]) -> dict[str, Any]:
    public_item = dict(item)
    extraction = item.get("extraction")
    if isinstance(extraction, dict):
        public_item["extraction"] = build_public_extraction_payload(extraction)
    return public_item


def _find_completed_record(state: dict[str, Any]) -> dict | None:
    batch_id = state.get("batch_id")
    file_name = Path(state.get("saved_path") or "").name
    if not file_name:
        return None

    if batch_id:
        path = COMPLETED_EXTRACTIONS_ROOT / f"{batch_id}.json"
        if path.exists():
            try:
                payload = json.loads(path.read_text(encoding="utf-8"))
                for record in payload.get("records") or []:
                    if str(record.get("file_name") or "").strip().lower() == file_name.lower():
                        return record
            except Exception:
                return None
        return None

    for record in _load_completed_records(limit=200):
        if str(record.get("file_name") or "").strip().lower() == file_name.lower():
            return record

    return None


def _find_saved_pdf_for_completed_record(record: dict[str, Any]) -> Path | None:
    batch_id = str(record.get("batch_id") or "").strip()
    file_name = str(record.get("file_name") or "").strip()
    if not file_name:
        return None

    candidates: list[Path] = []

    if batch_id:
        batch_dir = UPLOAD_ROOT / batch_id
        if batch_dir.exists():
            candidates.extend([path for path in batch_dir.glob(f"**/{file_name}") if path.is_file()])

    if not candidates:
        candidates.extend([path for path in UPLOAD_ROOT.glob(f"**/{file_name}") if path.is_file()])

    if not candidates:
        return None

    candidates.sort(key=lambda p: p.stat().st_mtime, reverse=True)
    return candidates[0]


def _find_latest_saved_pdf_by_name(file_name: str, *, batch_id: str | None = None) -> Path | None:
    safe_name = Path(str(file_name or "").strip()).name
    if not safe_name:
        return None

    candidates: list[Path] = []
    if batch_id:
        batch_dir = UPLOAD_ROOT / str(batch_id).strip()
        if batch_dir.exists():
            candidates.extend([path for path in batch_dir.glob(f"**/{safe_name}") if path.is_file()])

    if not candidates:
        candidates.extend([path for path in UPLOAD_ROOT.glob(f"**/{safe_name}") if path.is_file()])

    if not candidates:
        return None

    candidates.sort(key=lambda p: p.stat().st_mtime, reverse=True)
    return candidates[0]


def _persist_operation_completion_if_needed(operation_id: str, extraction: dict) -> None:
    state = EXTRACTION_PROGRESS_STATE.get(operation_id)
    if not state:
        return
    if state.get("completed_persisted"):
        return

    saved_path = state.get("saved_path")
    batch_id = state.get("batch_id")
    if not saved_path or not batch_id:
        return

    result = {
        "upload": {
            "original_filename": Path(saved_path).name,
            "saved_path": str(saved_path),
            "bytes": int(Path(saved_path).stat().st_size if Path(saved_path).exists() else 0),
        },
        "status": "ok",
        "extraction": extraction,
        "processing_progress": _build_processing_progress(extraction),
        "error": None,
    }
    _persist_completed_batch(batch_id, [result])

    _upsert_operation_progress(
        operation_id,
        {
            "completed_persisted": True,
        },
    )


def _refresh_operation_state_from_artifacts(operation_id: str) -> dict | None:
    state = EXTRACTION_PROGRESS_STATE.get(operation_id)
    if not state:
        return None

    if state.get("status") in {"cancelled", "canceled", "failed"}:
        return state

    if state.get("status") == "completed" and state.get("completed_persisted"):
        return state

    saved_path = state.get("saved_path")
    if not saved_path:
        return state

    saved_pdf = Path(saved_path)
    operation_started_ts = _iso_to_timestamp(state.get("started_at"))
    extraction = _find_extraction_payload_for_saved_pdf(saved_pdf, min_mtime=operation_started_ts)
    if extraction:
        progress = _build_processing_progress(extraction)
        refreshed = _upsert_operation_progress(
            operation_id,
            {
                "status": "completed",
                "stage": "completed",
                "total_pages": progress.get("total_pages", 0),
                "processed_pages": progress.get("processed_pages", 0),
                "failed_pages": progress.get("failed_pages", 0),
                "error": None,
            },
        )

        _persist_operation_completion_if_needed(operation_id, extraction)
        return refreshed

    record = _find_completed_record(state)
    if not record:
        if state.get("status") == "processing":
            if state.get("stage") == "timeout_waiting":
                return state

            updated_ts = _iso_to_timestamp(state.get("updated_at"))
            now_ts = datetime.now().timestamp()
            if updated_ts is not None and (now_ts - updated_ts) >= EXTRACTION_STALE_SECONDS:
                return _upsert_operation_progress(
                    operation_id,
                    {
                        "status": "failed",
                        "stage": "stale",
                        "error": (
                            "Extraction was marked failed because it stopped updating for "
                            f"more than {EXTRACTION_STALE_SECONDS} seconds."
                        ),
                    },
                )
        return state

    total_pages = int(record.get("total_pages", 0) or 0)
    ok_pages = int(record.get("ok_pages", 0) or 0)
    failed_pages = int(record.get("failed_pages", 0) or 0)

    refreshed = _upsert_operation_progress(
        operation_id,
        {
            "status": "completed",
            "stage": "completed",
            "total_pages": total_pages,
            "processed_pages": ok_pages,
            "failed_pages": failed_pages,
            "error": None,
            "completed_persisted": True,
        },
    )

    # Ensure legacy operations still get a completed artifact if one was not persisted yet.
    if not state.get("completed_persisted") and state.get("batch_id"):
        synthesized = _build_result_from_completed_record(saved_pdf, record)
        _persist_completed_batch(str(state.get("batch_id")), [synthesized])

    return refreshed


_ALLOWED_FILE_LAYOUT_TYPES = {"single_student_page", "multi_student_page"}


def _normalize_file_layout_type(raw_value: str | None) -> str | None:
    value = str(raw_value or "").strip().lower()
    if not value:
        return "multi_student_page"
    if value not in _ALLOWED_FILE_LAYOUT_TYPES:
        raise HTTPException(
            status_code=400,
            detail="Invalid file_layout_type. Expected single_student_page or multi_student_page.",
        )
    return value


async def _process_uploaded_pdf(
    file: UploadFile,
    batch_dir: Path,
    operation_id: str | None = None,
    file_layout_type: str | None = None,
) -> dict:
    if not file.filename:
        raise HTTPException(status_code=400, detail="Missing filename")

    extension = Path(file.filename).suffix.lower()
    if extension != ".pdf":
        raise HTTPException(status_code=400, detail="Only PDF files are supported")

    file_token = uuid4().hex[:12]
    safe_name = Path(file.filename).name
    dest_dir = batch_dir / f"{file_token}"
    dest_dir.mkdir(parents=True, exist_ok=True)

    saved_pdf = dest_dir / safe_name
    file_bytes = await file.read()
    if not file_bytes:
        raise HTTPException(status_code=400, detail="Uploaded file is empty")

    if operation_id:
        _get_cancel_event(operation_id).clear()
        _upsert_operation_progress(
            operation_id,
            {
                "status": "processing",
                "stage": "upload_received",
                "file_name": file.filename,
                "batch_dir": str(batch_dir),
                "saved_path": str(saved_pdf),
                "total_pages": 0,
                "processed_pages": 0,
                "failed_pages": 0,
                "error": None,
            },
        )

    saved_pdf.write_bytes(file_bytes)
    logger.info(
        "Starting extraction for file '%s' (%s bytes) with layout_type='%s'",
        file.filename,
        len(file_bytes),
        file_layout_type or "multi_student_page",
    )

    try:
        extraction = await asyncio.wait_for(
            extract_pdf_with_page_mapping_async(
                saved_pdf,
                output_root=EXTRACTION_ROOT,
                progress_callback=_make_progress_callback(operation_id) if operation_id else None,
                cancel_check=(lambda: _cancel_requested(operation_id)) if operation_id else None,
                file_layout_type=file_layout_type,
            ),
            timeout=EXTRACTION_REQUEST_TIMEOUT_SECONDS,
        )
        logger.info(
            "Extraction finished for '%s': total=%s ok=%s failed=%s",
            file.filename,
            extraction.get("total_pages", 0),
            extraction.get("ok_pages", 0),
            extraction.get("failed_pages", 0),
        )
    except TimeoutError:
        if operation_id:
            _get_cancel_event(operation_id).set()
        logger.error(
            "Extraction timeout for '%s' after %s seconds",
            file.filename,
            EXTRACTION_REQUEST_TIMEOUT_SECONDS,
        )
        if operation_id:
            _upsert_operation_progress(
                operation_id,
                {
                    "status": "failed",
                    "stage": "timeout",
                    "error": (
                        "Extraction timed out after "
                        f"{EXTRACTION_REQUEST_TIMEOUT_SECONDS} seconds, "
                        "and was stopped. Check your Gemini API keys."
                    ),
                },
            )
        return {
            "upload": {
                "original_filename": file.filename,
                "saved_path": str(saved_pdf),
                "bytes": len(file_bytes),
            },
            "status": "failed",
            "extraction": None,
            "processing_progress": _build_processing_progress(None),
            "error": (
                "Extraction timed out and was stopped. "
                "Most configured Gemini API keys appear invalid or denied."
            ),
        }
    except ExtractionCancelledError as exc:
        logger.info("Extraction cancelled for '%s': %s", file.filename, exc)
        if operation_id:
            _upsert_operation_progress(
                operation_id,
                {
                    "status": "cancelled",
                    "stage": "cancelled",
                    "error": str(exc),
                },
            )
        return {
            "upload": {
                "original_filename": file.filename,
                "saved_path": str(saved_pdf),
                "bytes": len(file_bytes),
            },
            "status": "cancelled",
            "extraction": None,
            "processing_progress": _build_processing_progress(None),
            "error": str(exc),
        }
    except Exception as exc:
        logger.exception("Extraction failed for '%s': %s", file.filename, exc)
        if operation_id:
            _upsert_operation_progress(
                operation_id,
                {
                    "status": "failed",
                    "stage": "failed",
                    "error": str(exc),
                },
            )
        return {
            "upload": {
                "original_filename": file.filename,
                "saved_path": str(saved_pdf),
                "bytes": len(file_bytes),
            },
            "status": "failed",
            "extraction": None,
            "processing_progress": _build_processing_progress(None),
            "error": str(exc),
        }

    progress = _build_processing_progress(extraction)

    if operation_id:
        _upsert_operation_progress(
            operation_id,
            {
                "status": "completed",
                "stage": "completed",
                "file_name": file.filename,
                "total_pages": progress.get("total_pages", 0),
                "processed_pages": progress.get("processed_pages", 0),
                "failed_pages": progress.get("failed_pages", 0),
                "error": None,
            },
        )

    return {
        "upload": {
            "original_filename": file.filename,
            "saved_path": str(saved_pdf),
            "bytes": len(file_bytes),
        },
        "status": "ok",
        "extraction": extraction,
        "processing_progress": progress,
        "error": None,
    }


async def _reprocess_saved_pdf(saved_pdf: Path, operation_id: str) -> dict:
    if not saved_pdf.exists() or not saved_pdf.is_file():
        raise HTTPException(status_code=404, detail="Saved PDF file for reprocess was not found")

    _upsert_operation_progress(
        operation_id,
        {
            "status": "processing",
            "stage": "reprocess_started",
            "file_name": saved_pdf.name,
            "saved_path": str(saved_pdf),
            "total_pages": 0,
            "processed_pages": 0,
            "failed_pages": 0,
            "error": None,
        },
    )
    _get_cancel_event(operation_id).clear()

    try:
        extraction = await asyncio.wait_for(
            extract_pdf_with_page_mapping_async(
                saved_pdf,
                output_root=EXTRACTION_ROOT,
                progress_callback=_make_progress_callback(operation_id),
                cancel_check=lambda: _cancel_requested(operation_id),
            ),
            timeout=EXTRACTION_REQUEST_TIMEOUT_SECONDS,
        )
    except TimeoutError:
        _get_cancel_event(operation_id).set()
        _upsert_operation_progress(
            operation_id,
            {
                "status": "failed",
                "stage": "timeout",
                "error": (
                    "Extraction timed out after "
                    f"{EXTRACTION_REQUEST_TIMEOUT_SECONDS} seconds, "
                    "and was stopped. Check your Gemini API keys."
                ),
            },
        )
        return {
            "upload": {
                "original_filename": saved_pdf.name,
                "saved_path": str(saved_pdf),
                "bytes": int(saved_pdf.stat().st_size),
            },
            "status": "failed",
            "extraction": None,
            "processing_progress": _build_processing_progress(None),
            "error": (
                "Extraction timed out and was stopped. "
                "Most configured Gemini API keys appear invalid or denied."
            ),
        }
    except ExtractionCancelledError as exc:
        _upsert_operation_progress(
            operation_id,
            {
                "status": "cancelled",
                "stage": "cancelled",
                "error": str(exc),
            },
        )
        return {
            "upload": {
                "original_filename": saved_pdf.name,
                "saved_path": str(saved_pdf),
                "bytes": int(saved_pdf.stat().st_size),
            },
            "status": "cancelled",
            "extraction": None,
            "processing_progress": _build_processing_progress(None),
            "error": str(exc),
        }
    except Exception as exc:
        logger.exception("Reprocess failed for '%s': %s", saved_pdf.name, exc)
        _upsert_operation_progress(
            operation_id,
            {
                "status": "failed",
                "stage": "failed",
                "error": str(exc),
            },
        )
        return {
            "upload": {
                "original_filename": saved_pdf.name,
                "saved_path": str(saved_pdf),
                "bytes": int(saved_pdf.stat().st_size),
            },
            "status": "failed",
            "extraction": None,
            "processing_progress": _build_processing_progress(None),
            "error": str(exc),
        }

    progress = _build_processing_progress(extraction)
    _upsert_operation_progress(
        operation_id,
        {
            "status": "completed",
            "stage": "completed",
            "file_name": saved_pdf.name,
            "saved_path": str(saved_pdf),
            "total_pages": progress.get("total_pages", 0),
            "processed_pages": progress.get("processed_pages", 0),
            "failed_pages": progress.get("failed_pages", 0),
            "error": None,
        },
    )

    return {
        "upload": {
            "original_filename": saved_pdf.name,
            "saved_path": str(saved_pdf),
            "bytes": int(saved_pdf.stat().st_size),
        },
        "status": "ok",
        "extraction": extraction,
        "processing_progress": progress,
        "error": None,
    }


def _build_completed_record(batch_id: str, item: dict, *, processed_at: str) -> dict | None:
    extraction = item.get("extraction") or {}
    upload = item.get("upload") or {}
    file_name = upload.get("original_filename") or Path(extraction.get("file_path", "unknown.pdf")).name
    explicit_error = str(item.get("error") or "").strip()
    saved_path = upload.get("saved_path") or extraction.get("file_path")
    saved_pdf = Path(saved_path) if saved_path else Path(file_name)
    pages, total_pages, ok_pages, failed_pages = _expand_page_results(extraction, saved_pdf, explicit_error)

    page_error = next(
        (
            str(page.get("error") or "").strip()
            for page in pages
            if str(page.get("status") or "").strip().lower() in {"failed", "missing"}
            and str(page.get("error") or "").strip()
        ),
        "",
    )
    error_text = explicit_error or page_error or None

    return {
        "id": f"{batch_id}::{file_name}",
        "batch_id": batch_id,
        "file_name": file_name,
        "processed_at": processed_at,
        "status": item.get("status"),
        "error": error_text,
        "total_pages": total_pages,
        "ok_pages": ok_pages,
        "failed_pages": failed_pages,
        "privacy_mode": extraction.get("privacy_mode") or "none",
        "anonymized_student_count": int(extraction.get("anonymized_student_count", 0) or 0),
        "pages": [
            {
                "page_number": int(page.get("page_number", 0) or 0),
                "status": page.get("status"),
                "image_path": page.get("image_path"),
                "result": page.get("result"),
                "error": page.get("error"),
                "privacy_mode": page.get("privacy_mode") or "none",
                "privacy": page.get("privacy"),
            }
            for page in pages
        ],
    }


def _persist_completed_batch(batch_id: str, results: list[dict]) -> None:
    COMPLETED_EXTRACTIONS_ROOT.mkdir(parents=True, exist_ok=True)
    processed_at = datetime.now().isoformat(timespec="seconds")

    records = [
        record
        for result in results
        if (record := _build_completed_record(batch_id, result, processed_at=processed_at)) is not None
    ]

    if not records:
        return

    path = COMPLETED_EXTRACTIONS_ROOT / f"{batch_id}.json"
    existing_records: list[dict] = []
    if path.exists():
        try:
            existing_payload = json.loads(path.read_text(encoding="utf-8"))
            existing_records = existing_payload.get("records") or []
        except Exception:
            existing_records = []

    merged_by_id: dict[str, dict] = {}
    ordered_ids: list[str] = []
    for item in existing_records + records:
        rid = str(item.get("id") or "").strip()
        if not rid:
            continue
        if rid not in merged_by_id:
            ordered_ids.append(rid)
        merged_by_id[rid] = item

    merged_records = [merged_by_id[rid] for rid in ordered_ids if rid in merged_by_id]
    payload = {
        "batch_id": batch_id,
        "processed_at": processed_at,
        "count": len(merged_records),
        "records": merged_records,
    }
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")


def _load_completed_records(limit: int = 50) -> list[dict]:
    if not COMPLETED_EXTRACTIONS_ROOT.exists():
        return []

    files = sorted(
        COMPLETED_EXTRACTIONS_ROOT.glob("*.json"),
        key=lambda p: p.stat().st_mtime,
        reverse=True,
    )

    records: list[dict] = []
    for file in files:
        try:
            payload = json.loads(file.read_text(encoding="utf-8"))
            batch_records = payload.get("records") or []
            for item in batch_records:
                records.append(item)
                if len(records) >= limit:
                    return records
        except Exception:
            continue

    return records


def _find_completed_record_by_id(record_id: str) -> dict | None:
    if not COMPLETED_EXTRACTIONS_ROOT.exists():
        return None

    for file in COMPLETED_EXTRACTIONS_ROOT.glob("*.json"):
        try:
            payload = json.loads(file.read_text(encoding="utf-8"))
            for item in payload.get("records") or []:
                if str(item.get("id")) == record_id:
                    return item
        except Exception:
            continue

    return None


def _delete_completed_record(record_id: str) -> bool:
    return _delete_completed_record_with_payload(record_id) is not None


def _delete_completed_record_with_payload(record_id: str) -> dict | None:
    if not COMPLETED_EXTRACTIONS_ROOT.exists():
        return None

    for file in COMPLETED_EXTRACTIONS_ROOT.glob("*.json"):
        try:
            payload = json.loads(file.read_text(encoding="utf-8"))
            batch_records = payload.get("records") or []
            deleted_record: dict | None = None
            kept_records: list[dict] = []
            for item in batch_records:
                if deleted_record is None and str(item.get("id")) == str(record_id):
                    deleted_record = item
                    continue
                kept_records.append(item)

            if deleted_record is None:
                continue

            if kept_records:
                payload["records"] = kept_records
                payload["count"] = len(kept_records)
                file.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
            else:
                file.unlink(missing_ok=True)
            return deleted_record
        except Exception:
            continue

    return None


def _is_path_within_root(path: Path, root: Path) -> bool:
    try:
        path.resolve().relative_to(root.resolve())
        return True
    except Exception:
        return False


def _prune_empty_parent_dirs(start_dir: Path, root_dir: Path) -> None:
    current = start_dir
    while True:
        if not _is_path_within_root(current, root_dir):
            return
        if current.resolve() == root_dir.resolve():
            return
        try:
            current.rmdir()
        except OSError:
            return
        current = current.parent


def _cleanup_storage_for_completed_record(record: dict | None) -> dict[str, Any]:
    if not isinstance(record, dict):
        return {"deleted_paths": [], "errors": []}

    deleted_paths: list[str] = []
    errors: list[str] = []

    saved_pdf = _find_saved_pdf_for_completed_record(record)
    if saved_pdf:
        try:
            if saved_pdf.exists() and _is_path_within_root(saved_pdf, PROJECT_ROOT / "tmp"):
                saved_pdf.unlink(missing_ok=True)
                deleted_paths.append(str(saved_pdf))
                _prune_empty_parent_dirs(saved_pdf.parent, UPLOAD_ROOT)
        except Exception as exc:
            errors.append(f"upload cleanup failed for {saved_pdf}: {exc}")

    extraction_dirs: set[Path] = set()
    for page in record.get("pages") or []:
        image_path = page.get("image_path")
        if not image_path:
            continue
        try:
            candidate = Path(str(image_path)).resolve()
        except Exception:
            continue
        if _is_path_within_root(candidate, EXTRACTION_ROOT):
            extraction_dirs.add(candidate.parent)

    for extraction_dir in sorted(extraction_dirs, key=lambda p: len(str(p)), reverse=True):
        try:
            if extraction_dir.exists() and _is_path_within_root(extraction_dir, EXTRACTION_ROOT):
                shutil.rmtree(extraction_dir)
                deleted_paths.append(str(extraction_dir))
                _prune_empty_parent_dirs(extraction_dir.parent, EXTRACTION_ROOT)
        except Exception as exc:
            errors.append(f"extraction cleanup failed for {extraction_dir}: {exc}")

    return {
        "deleted_paths": deleted_paths,
        "errors": errors,
    }


def _upsert_completed_record_snapshot(record_id: str, updated_record: dict) -> bool:
    if not COMPLETED_EXTRACTIONS_ROOT.exists():
        return False
    if not record_id or not isinstance(updated_record, dict):
        return False

    try:
        sanitized_record = json.loads(json.dumps(updated_record, ensure_ascii=False))
    except Exception:
        sanitized_record = dict(updated_record)

    for file in COMPLETED_EXTRACTIONS_ROOT.glob("*.json"):
        try:
            payload = json.loads(file.read_text(encoding="utf-8"))
            batch_records = payload.get("records") or []
            changed = False

            for idx, item in enumerate(batch_records):
                if str(item.get("id")) != str(record_id):
                    continue

                merged = dict(item)
                merged.update(sanitized_record)
                merged["id"] = item.get("id") or record_id
                if item.get("batch_id") and not merged.get("batch_id"):
                    merged["batch_id"] = item.get("batch_id")
                if item.get("file_name") and not merged.get("file_name"):
                    merged["file_name"] = item.get("file_name")
                batch_records[idx] = merged
                changed = True
                break

            if not changed:
                continue

            payload["records"] = batch_records
            payload["count"] = len(batch_records)
            file.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
            return True
        except Exception:
            continue

    return False


@app.post("/extract/pdf")
async def extract_pdf(
    file: UploadFile = File(...),
    operation_id: str | None = Form(default=None),
    file_layout_type: str | None = Form(default=None),
) -> dict:
    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    batch_id = f"batch_{timestamp}_{uuid4().hex[:8]}"
    batch_dir = UPLOAD_ROOT / batch_id
    batch_dir.mkdir(parents=True, exist_ok=True)

    if operation_id:
        _upsert_operation_progress(operation_id, {"batch_id": batch_id})

    normalized_layout_type = _normalize_file_layout_type(file_layout_type)
    result = await _process_uploaded_pdf(
        file,
        batch_dir,
        operation_id=operation_id,
        file_layout_type=normalized_layout_type,
    )
    if _should_persist_completed_result(result.get("status")):
        _persist_completed_batch(batch_id, [result])
    batch_progress = _build_batch_processing_progress([result])
    public_result = _build_public_result_item(result)
    return {
        "batch_id": batch_id,
        "total_files": 1,
        "processed_files": 1 if result.get("status") == "ok" else 0,
        "failed_files": 0 if result.get("status") == "ok" else 1,
        "batch_processing_progress": batch_progress,
        "operation_id": operation_id,
        "results": [public_result],
    }


@app.post("/extract/pdfs")
async def extract_pdfs(
    files: list[UploadFile] = File(...),
    operation_id: str | None = Form(default=None),
    file_layout_type: str | None = Form(default=None),
) -> dict:
    if not files:
        raise HTTPException(status_code=400, detail="No files provided")

    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    batch_id = f"batch_{timestamp}_{uuid4().hex[:8]}"
    batch_dir = UPLOAD_ROOT / batch_id
    batch_dir.mkdir(parents=True, exist_ok=True)

    if operation_id:
        _upsert_operation_progress(operation_id, {"batch_id": batch_id})

    normalized_layout_type = _normalize_file_layout_type(file_layout_type)
    results: list[dict] = []
    for upload in files:
        item = await _process_uploaded_pdf(
            upload,
            batch_dir,
            operation_id=operation_id,
            file_layout_type=normalized_layout_type,
        )
        results.append(item)

    processed = sum(1 for item in results if item.get("status") == "ok")
    failed = len(results) - processed
    terminal_results = [item for item in results if _should_persist_completed_result(item.get("status"))]
    if terminal_results:
        _persist_completed_batch(batch_id, terminal_results)
    batch_progress = _build_batch_processing_progress(results)
    public_results = [_build_public_result_item(item) for item in results]

    return {
        "batch_id": batch_id,
        "total_files": len(results),
        "processed_files": processed,
        "failed_files": failed,
        "batch_processing_progress": batch_progress,
        "operation_id": operation_id,
        "results": public_results,
    }


@app.post("/extract/reprocess")
async def reprocess_extraction(payload: dict = Body(...)) -> dict:
    record_id = str(payload.get("record_id") or "").strip()
    file_name_hint = str(payload.get("file_name") or "").strip()
    batch_id_hint = str(payload.get("batch_id") or "").strip()
    operation_id = str(payload.get("operation_id") or "").strip() or f"op_reprocess_{uuid4().hex[:10]}"

    if not record_id and not file_name_hint:
        raise HTTPException(status_code=400, detail="record_id or file_name is required")

    records = _load_completed_records(limit=500)
    record = next((item for item in records if str(item.get("id") or "") == record_id), None) if record_id else None

    saved_pdf: Path | None = None
    if record:
        saved_pdf = _find_saved_pdf_for_completed_record(record)
        if saved_pdf is None:
            saved_pdf = _find_latest_saved_pdf_by_name(
                str(record.get("file_name") or "").strip(),
                batch_id=str(record.get("batch_id") or "").strip() or None,
            )
    else:
        saved_pdf = _find_latest_saved_pdf_by_name(
            file_name_hint,
            batch_id=batch_id_hint or None,
        )

    if not saved_pdf:
        if record_id:
            raise HTTPException(status_code=404, detail="Completed extraction record not found")
        raise HTTPException(status_code=404, detail="Original uploaded PDF for this file was not found")

    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    batch_id = f"batch_{timestamp}_{uuid4().hex[:8]}"

    _upsert_operation_progress(
        operation_id,
        {
            "batch_id": batch_id,
            "status": "processing",
            "stage": "queued",
            "file_name": saved_pdf.name,
            "saved_path": str(saved_pdf),
            "total_pages": 0,
            "processed_pages": 0,
            "failed_pages": 0,
            "error": None,
        },
    )

    result = await _reprocess_saved_pdf(saved_pdf, operation_id)

    if _should_persist_completed_result(result.get("status")):
        _persist_completed_batch(batch_id, [result])

    batch_progress = _build_batch_processing_progress([result])
    public_result = _build_public_result_item(result)
    return {
        "batch_id": batch_id,
        "total_files": 1,
        "processed_files": 1 if result.get("status") == "ok" else 0,
        "failed_files": 0 if result.get("status") == "ok" else 1,
        "batch_processing_progress": batch_progress,
        "operation_id": operation_id,
        "results": [public_result],
    }


@app.get("/extract/progress/{operation_id}")
async def get_extraction_progress(operation_id: str) -> dict:
    progress = _refresh_operation_state_from_artifacts(operation_id)
    if not progress:
        raise HTTPException(status_code=404, detail="Unknown operation_id")
    return progress


@app.post("/extract/cancel/{operation_id}")
async def cancel_extraction(operation_id: str) -> dict:
    state = EXTRACTION_PROGRESS_STATE.get(operation_id)
    if not state:
        raise HTTPException(status_code=404, detail="Unknown operation_id")

    status = str(state.get("status") or "").strip().lower()
    if _is_terminal_status(status):
        return {
            "operation_id": operation_id,
            "status": status or "completed",
            "message": "Operation is already in a terminal state.",
        }

    _get_cancel_event(operation_id).set()
    progress = _upsert_operation_progress(
        operation_id,
        {
            "status": "cancelled",
            "stage": "cancelled",
            "error": "Cancellation requested by user.",
        },
    )

    batch_id = str(progress.get("batch_id") or "").strip()
    saved_path = str(progress.get("saved_path") or "").strip()
    if batch_id and saved_path:
        saved_pdf = Path(saved_path)
        cancel_result = {
            "upload": {
                "original_filename": saved_pdf.name,
                "saved_path": str(saved_pdf),
                "bytes": int(saved_pdf.stat().st_size) if saved_pdf.exists() else 0,
            },
            "status": "cancelled",
            "extraction": None,
            "processing_progress": _build_processing_progress(None),
            "error": str(progress.get("error") or "Cancellation requested by user."),
        }
        _persist_completed_batch(batch_id, [cancel_result])

    return {
        "operation_id": operation_id,
        "status": progress.get("status"),
        "message": "Cancellation requested.",
    }


@app.get("/extract/completed")
async def get_completed_extractions(limit: int = Query(default=50, ge=1, le=500)) -> dict:
    records = _load_completed_records(limit=limit)
    return {
        "count": len(records),
        "records": [build_public_completed_record(record) for record in records],
    }


@app.delete("/extract/completed/{record_id}")
async def delete_completed_extraction(record_id: str, purge_db: bool = Query(default=False)) -> dict:
    deleted_record = _delete_completed_record_with_payload(record_id)
    if not deleted_record:
        raise HTTPException(status_code=404, detail="Completed extraction record not found")

    cleanup_report = _cleanup_storage_for_completed_record(deleted_record)
    db_cleanup: dict[str, Any] | None = None
    db_cleanup_error: str | None = None

    if purge_db:
        if not _db_writes_enabled():
            db_cleanup_error = "Database writes are disabled (ALLOW_DB_WRITES=false)."
        else:
            try:
                with get_session() as db:
                    db_cleanup = purge_validation_record(db, deleted_record)
            except Exception as exc:
                logger.exception("DB purge failed for completed record_id=%s: %s", record_id, exc)
                db_cleanup_error = str(exc)

    response = {
        "status": "ok",
        "deleted_id": record_id,
        "deleted_file_name": deleted_record.get("file_name"),
        "storage_cleanup": cleanup_report,
    }
    if purge_db:
        response["db_cleanup"] = db_cleanup
        if db_cleanup_error:
            response["db_cleanup_error"] = db_cleanup_error
            response["db_cleanup_status"] = "failed"
        else:
            response["db_cleanup_status"] = "ok"
    return response


@app.get("/students")
async def list_students(
    q: str | None = Query(default=None),
    specialization: str | None = Query(default=None),
    diploma: str | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=15, ge=1, le=200),
) -> dict:
    q_norm = str(q or "").strip().lower()
    specialization_norm = str(specialization or "").strip().lower()
    diploma_norm = str(diploma or "").strip().lower()

    with get_session() as db:
        students = (
            db.query(Etudiant)
            .options(
                selectinload(Etudiant.inscriptions)
                .selectinload(Inscription.formation)
                .selectinload(Formation.programme),
                selectinload(Etudiant.inscriptions)
                .selectinload(Inscription.formation)
                .selectinload(Formation.annee_universitaire),
                selectinload(Etudiant.inscriptions).selectinload(Inscription.groupe),
            )
            .order_by(Etudiant.nom.asc(), Etudiant.prenom.asc(), Etudiant.id.asc())
            .all()
        )
        rows = [_build_students_main_row(student) for student in students]

    if q_norm:
        rows = [
            row
            for row in rows
            if q_norm in str(row.get("matricule") or "").lower()
            or q_norm in str(row.get("last_name") or "").lower()
            or q_norm in str(row.get("first_name") or "").lower()
        ]

    if specialization_norm:
        rows = [
            row
            for row in rows
            if str(row.get("specialization") or "").lower() == specialization_norm
        ]

    if diploma_norm:
        rows = [
            row
            for row in rows
            if str(row.get("diploma") or "").lower() == diploma_norm
        ]

    total = len(rows)
    start = (page - 1) * page_size
    end = start + page_size

    return {
        "page": page,
        "page_size": page_size,
        "total": total,
        "items": rows[start:end],
    }


@app.get("/dashboard/overview")
async def dashboard_overview() -> dict[str, Any]:
    years = list(range(1974, 1985))
    per_year = {year: {"total": 0, "success": 0, "failure": 0, "avg_sum": 0.0} for year in years}
    gender_counts = defaultdict(int)

    with get_session() as db:
        students = (
            db.query(Etudiant)
            .options(
                selectinload(Etudiant.inscriptions)
                .selectinload(Inscription.formation)
                .selectinload(Formation.programme),
                selectinload(Etudiant.inscriptions)
                .selectinload(Inscription.formation)
                .selectinload(Formation.annee_universitaire),
                selectinload(Etudiant.inscriptions).selectinload(Inscription.groupe),
            )
            .order_by(Etudiant.nom.asc(), Etudiant.prenom.asc(), Etudiant.id.asc())
            .all()
        )

        mapped_students: list[dict[str, Any]] = []
        for student in students:
            row = _build_students_main_row(student)
            latest = _latest_valid_inscription(student)
            admitted = _is_admitted(latest.decisionJury if latest else None)
            avg = float(latest.moy) if latest and latest.moy is not None else (12.0 if admitted else 9.0)
            gender_counts[_resolve_gender_code(student)] += 1
            match = re.search(r"(\d{4})-(\d{4})", str(row.get("formation") or ""))
            promo = match.group(0) if match else "N/A"
            mapped_students.append(
                {
                    "student_id": row["student_id"],
                    "mat": str(row.get("matricule") or "N/A"),
                    "name": f"{str(row.get('first_name') or '').strip()} {str(row.get('last_name') or '').strip()}".strip() or "N/A",
                    "promo": promo,
                    "avg": round(float(avg), 2),
                    "status": "Graduate" if admitted else "Non-Graduate",
                }
            )

        mapped_students.sort(key=lambda item: item["avg"], reverse=True)
        for idx, item in enumerate(mapped_students, start=1):
            item["rank"] = idx

        module_rows = (
            db.query(
                Matiere.code.label("code"),
                Matiere.title.label("name"),
                Resultat.moy.label("moy"),
            )
            .join(Module, Module.id == Resultat.module_id)
            .join(Matiere, Matiere.id == Module.matiere_id)
            .all()
        )

        # Yearly distribution based on inscriptions in each academic year
        for student in students:
            for inscription in student.inscriptions or []:
                formation = inscription.formation
                annee = formation.annee_universitaire if formation else None
                if not annee or not annee.date_debut:
                    continue
                year_start = int(annee.date_debut.year)
                if year_start not in per_year:
                    continue
                admitted = _is_admitted(inscription.decisionJury)
                grade = float(inscription.moy) if inscription.moy is not None else (12.0 if admitted else 9.0)
                per_year[year_start]["total"] += 1
                per_year[year_start]["avg_sum"] += grade
                if admitted:
                    per_year[year_start]["success"] += 1
                else:
                    per_year[year_start]["failure"] += 1

    module_buckets: dict[str, dict[str, Any]] = {}
    for row in module_rows:
        code = str(row.code or "N/A")
        name = str(row.name or "N/A")
        key = f"{code}::{name}"
        bucket = module_buckets.setdefault(
            key,
            {
                "code": code,
                "name": name,
                "grades": [],
            },
        )
        if row.moy is not None:
            bucket["grades"].append(float(row.moy))

    modules_data: list[dict[str, Any]] = []
    for bucket in module_buckets.values():
        grades = bucket["grades"]
        students_count = len(grades)
        if students_count:
            avg_grade = sum(grades) / students_count
            success_count = sum(1 for value in grades if value >= 10)
            failure_count = students_count - success_count
            success_rate = (success_count / students_count) * 100
            failure_rate = (failure_count / students_count) * 100
            mean = avg_grade
            variance = sum((value - mean) ** 2 for value in grades) / students_count
            dispersion = math.sqrt(variance)
        else:
            avg_grade = 0.0
            success_rate = 0.0
            failure_rate = 0.0
            dispersion = 0.0

        modules_data.append(
            {
                "code": bucket["code"],
                "name": bucket["name"],
                "students": students_count,
                "grade": round(avg_grade, 2),
                "success": round(success_rate, 2),
                "failure": round(failure_rate, 2),
                "disp": round(dispersion, 2),
            }
        )

    modules_data.sort(key=lambda item: item["success"], reverse=True)
    top_modules = modules_data[:10]
    students_count = len(mapped_students)
    admitted_count = sum(1 for item in mapped_students if item["status"] == "Graduate")
    failed_count = students_count - admitted_count
    denom = students_count if students_count else 1
    all_grades = [float(item["avg"]) for item in mapped_students if item.get("avg") is not None]
    if all_grades:
        all_grades.sort()
        middle = len(all_grades) // 2
        if len(all_grades) % 2 == 0:
            median_grade = (all_grades[middle - 1] + all_grades[middle]) / 2
        else:
            median_grade = all_grades[middle]
        mean_grade = sum(all_grades) / len(all_grades)
        variance = sum((value - mean_grade) ** 2 for value in all_grades) / len(all_grades)
        std_deviation = math.sqrt(variance)
    else:
        median_grade = 0.0
        std_deviation = 0.0

    success_series = []
    failure_series = []
    avg_series = []
    students_series = []
    for year in years:
        bucket = per_year[year]
        total = bucket["total"]
        success_series.append(round((bucket["success"] / total) * 100, 2) if total else 0.0)
        failure_series.append(round((bucket["failure"] / total) * 100, 2) if total else 0.0)
        avg_series.append(round((bucket["avg_sum"] / total), 2) if total else 0.0)
        students_series.append(total)

    male_count = gender_counts.get("M", 0)
    female_count = gender_counts.get("F", 0)
    male_pct = round((male_count / denom) * 100, 2)
    female_pct = round((female_count / denom) * 100, 2)

    documents_count = 0
    if COMPLETED_EXTRACTIONS_ROOT.exists():
        documents_count = sum(1 for _ in COMPLETED_EXTRACTIONS_ROOT.glob("*.json"))

    return {
        "kpis": {
            "students_count": students_count,
            "graduates_count": admitted_count,
            "non_graduates_count": failed_count,
            "success_rate": round((admitted_count / denom) * 100, 2),
            "failure_rate": round((failed_count / denom) * 100, 2),
            "avg_grade": round((sum(item["avg"] for item in mapped_students) / denom), 2),
            "median_grade": round(median_grade, 2),
            "std_deviation": round(std_deviation, 2),
            "promotions_count": sum(1 for value in students_series if value > 0),
            "documents_count": documents_count,
        },
        "promotion_series": {
            "years": years,
            "success": success_series,
            "failure": failure_series,
            "average": avg_series,
            "students": students_series,
        },
        "gender_distribution": {
            "male_count": male_count,
            "female_count": female_count,
            "male": male_pct,
            "female": female_pct,
        },
        "students": {
            "count": len(mapped_students),
            "top10": mapped_students[:10],
            "all": mapped_students,
        },
        "modules": {
            "table": modules_data,
            "top10_success": top_modules,
        },
    }


@app.get("/statistics/overview")
async def statistics_overview() -> dict[str, Any]:
    years = list(range(1974, 1985))
    per_year = {year: {"total": 0, "success": 0, "failure": 0, "grade_sum": 0.0} for year in years}

    total_students = 0
    total_success = 0
    total_failure = 0
    total_grade_sum = 0.0
    grade_distribution = [0, 0, 0, 0, 0, 0, 0]
    gender_counts = defaultdict(int)

    with get_session() as db:
        students = (
            db.query(Etudiant)
            .options(
                selectinload(Etudiant.inscriptions)
                .selectinload(Inscription.formation)
                .selectinload(Formation.annee_universitaire),
            )
            .all()
        )

        for student in students:
            valid = _latest_valid_inscription(student)
            if valid is None:
                continue
            total_students += 1
            gender_counts[_resolve_gender_code(student)] += 1

            # Global KPIs are based on latest valid inscription
            admitted_latest = _is_admitted(valid.decisionJury)
            grade_latest = float(valid.moy) if valid.moy is not None else (12.0 if admitted_latest else 9.0)
            total_grade_sum += grade_latest
            if admitted_latest:
                total_success += 1
            else:
                total_failure += 1

            # Yearly series are based on all inscriptions by academic year
            for inscription in student.inscriptions or []:
                formation = inscription.formation
                annee = formation.annee_universitaire if formation else None
                if not annee or not annee.date_debut:
                    continue
                year_start = int(annee.date_debut.year)
                if year_start not in per_year:
                    continue

                admitted = _is_admitted(inscription.decisionJury)
                grade = float(inscription.moy) if inscription.moy is not None else (12.0 if admitted else 9.0)

                bucket = per_year[year_start]
                bucket["total"] += 1
                bucket["grade_sum"] += grade
                if admitted:
                    bucket["success"] += 1
                else:
                    bucket["failure"] += 1

                if grade < 5:
                    grade_distribution[0] += 1
                elif grade < 10:
                    grade_distribution[1] += 1
                elif grade < 12:
                    grade_distribution[2] += 1
                elif grade < 14:
                    grade_distribution[3] += 1
                elif grade < 16:
                    grade_distribution[4] += 1
                elif grade < 18:
                    grade_distribution[5] += 1
                else:
                    grade_distribution[6] += 1

    students_series = []
    success_series = []
    failure_series = []
    average_series = []
    used_promotions = 0

    for year in years:
        bucket = per_year[year]
        total = bucket["total"]
        if total > 0:
            used_promotions += 1
        success_rate = (bucket["success"] / total) * 100 if total else 0.0
        failure_rate = (bucket["failure"] / total) * 100 if total else 0.0
        avg = (bucket["grade_sum"] / total) if total else 0.0
        students_series.append(total)
        success_series.append(round(success_rate, 2))
        failure_series.append(round(failure_rate, 2))
        average_series.append(round(avg, 2))

    total_for_rates = total_students if total_students else 1
    male_count = gender_counts.get("M", 0)
    female_count = gender_counts.get("F", 0)
    male_pct = round((male_count / total_for_rates) * 100, 2)
    female_pct = round((female_count / total_for_rates) * 100, 2)
    all_grades: list[float] = []
    for bucket, lower, upper in [
        (grade_distribution[0], 0.0, 5.0),
        (grade_distribution[1], 5.0, 10.0),
        (grade_distribution[2], 10.0, 12.0),
        (grade_distribution[3], 12.0, 14.0),
        (grade_distribution[4], 14.0, 16.0),
        (grade_distribution[5], 16.0, 18.0),
        (grade_distribution[6], 18.0, 20.0),
    ]:
        if bucket > 0:
            midpoint = (lower + upper) / 2
            all_grades.extend([midpoint] * int(bucket))
    if all_grades:
        all_grades.sort()
        mid = len(all_grades) // 2
        if len(all_grades) % 2 == 0:
            median_grade = (all_grades[mid - 1] + all_grades[mid]) / 2
        else:
            median_grade = all_grades[mid]
        avg_grade = total_grade_sum / total_for_rates
        variance = sum((value - avg_grade) ** 2 for value in all_grades) / len(all_grades)
        std_deviation = math.sqrt(variance)
    else:
        median_grade = 0.0
        std_deviation = 0.0

    return {
        "years": years,
        "kpis": {
            "total_students": total_students,
            "graduates_count": total_success,
            "non_graduates_count": total_failure,
            "success_rate": round((total_success / total_for_rates) * 100, 2),
            "failure_rate": round((total_failure / total_for_rates) * 100, 2),
            "avg_grade": round((total_grade_sum / total_for_rates), 2),
            "median_grade": round(median_grade, 2),
            "std_deviation": round(std_deviation, 2),
            "promotions_count": used_promotions,
        },
        "series": {
            "students": students_series,
            "success": success_series,
            "failure": failure_series,
            "average": average_series,
        },
        "grade_distribution": grade_distribution,
        "gender_distribution": {
            "male_count": male_count,
            "female_count": female_count,
            "male": male_pct,
            "female": female_pct,
        },
    }


@app.get("/students/{student_id}")
async def get_student(student_id: str) -> dict:
    student_uuid = _parse_uuid(student_id)
    if student_uuid is None:
        raise HTTPException(status_code=400, detail="student_id must be a valid UUID")
    with get_session() as db:
        student = (
            db.query(Etudiant)
            .options(
                selectinload(Etudiant.inscriptions)
                .selectinload(Inscription.formation)
                .selectinload(Formation.programme),
                selectinload(Etudiant.inscriptions)
                .selectinload(Inscription.formation)
                .selectinload(Formation.annee_universitaire),
                selectinload(Etudiant.inscriptions).selectinload(Inscription.groupe),
            )
            .filter(Etudiant.id == student_uuid)
            .first()
        )

        if not student:
            raise HTTPException(status_code=404, detail="Student not found")

        row = _build_students_main_row(student)

    return row


@app.get("/students/{student_id}/profile")
async def get_student_profile(student_id: str, academic_year: str | None = Query(default=None)) -> dict:
    student_uuid = _parse_uuid(student_id)
    if student_uuid is None:
        raise HTTPException(status_code=400, detail="student_id must be a valid UUID")
    with get_session() as db:
        student = (
            db.query(Etudiant)
            .options(
                selectinload(Etudiant.inscriptions)
                .selectinload(Inscription.formation)
                .selectinload(Formation.programme),
                selectinload(Etudiant.inscriptions)
                .selectinload(Inscription.formation)
                .selectinload(Formation.annee_universitaire),
                selectinload(Etudiant.inscriptions).selectinload(Inscription.groupe),
                selectinload(Etudiant.inscriptions)
                .selectinload(Inscription.periodes)
                .selectinload(InscriptionPeriode.periode_programme),
                selectinload(Etudiant.inscriptions)
                .selectinload(Inscription.periodes)
                .selectinload(InscriptionPeriode.resultats)
                .selectinload(Resultat.module)
                .selectinload(Module.matiere),
            )
            .filter(Etudiant.id == student_uuid)
            .first()
        )

        if not student:
            raise HTTPException(status_code=404, detail="Student not found")

        return _build_student_profile(student, academic_year=academic_year)


@app.get("/students/{student_id}/report")
async def get_student_report(student_id: str, academic_year: str | None = Query(default=None)) -> Response:
    student_uuid = _parse_uuid(student_id)
    if student_uuid is None:
        raise HTTPException(status_code=400, detail="student_id must be a valid UUID")

    try:
        with get_session() as db:
            student = (
                db.query(Etudiant)
                .options(
                    selectinload(Etudiant.inscriptions).selectinload(Inscription.formation).selectinload(Formation.programme),
                    selectinload(Etudiant.inscriptions).selectinload(Inscription.formation).selectinload(Formation.annee_universitaire),
                    selectinload(Etudiant.inscriptions).selectinload(Inscription.groupe),
                    selectinload(Etudiant.inscriptions)
                    .selectinload(Inscription.periodes)
                    .selectinload(InscriptionPeriode.periode_programme),
                    selectinload(Etudiant.inscriptions)
                    .selectinload(Inscription.periodes)
                    .selectinload(InscriptionPeriode.resultats)
                    .selectinload(Resultat.module)
                    .selectinload(Module.matiere),
                )
                .filter(Etudiant.id == student_uuid)
                .first()
            )

            if not student:
                raise HTTPException(status_code=404, detail="Student not found")

            profile = _build_student_profile(student, academic_year=academic_year)

        try:
            pdf_bytes = build_student_report_pdf(profile)
        except RuntimeError as exc:
            logger.warning("PDF conversion failed, returning DOCX instead: %s", exc)
            docx_path = build_student_report_docx(profile)
            return Response(
                content=docx_path.read_bytes(),
                media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                headers={
                    "Content-Disposition": 'attachment; filename="student_report_last.docx"',
                },
            )
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Failed to generate student report: %s", exc)
        raise HTTPException(status_code=500, detail="Failed to generate report") from exc

    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": 'attachment; filename="student_report_last.pdf"',
        },
    )


@app.post("/verify/students/save")
async def save_verified_students(payload: dict = Body(...)) -> dict:
    if not _db_writes_enabled():
        raise HTTPException(
            status_code=403,
            detail="Database writes are disabled for testing. Set ALLOW_DB_WRITES=true to enable this endpoint.",
        )

    students = payload.get("students")
    annee_univ = payload.get("annee_univ")

    if not isinstance(students, list) or not students:
        raise HTTPException(status_code=400, detail="Payload must contain a non-empty students list")

    saved_items: list[dict] = []
    failed_items: list[dict] = []

    for index, item in enumerate(students):
        nom = (item.get("nom") or "").strip()
        prenom = (item.get("prenom") or "").strip()
        if not nom or not prenom:
            failed_items.append(
                {
                    "index": index,
                    "status": "failed",
                    "error": "nom and prenom are required",
                    "student": item,
                }
            )
            continue

        is_first_year = bool(item.get("is_first_year", False))

        try:
            with get_session() as db:
                matricule_info = resolve_student_matricule(
                    db,
                    nom=nom,
                    prenom=prenom,
                    annee_univ=annee_univ,
                    is_first_year=is_first_year,
                    provided_matricule=item.get("matricule"),
                    date_naissance=item.get("date_naissance"),
                    source={"payload": item, "annee_univ": annee_univ},
                )

                matricule = str(matricule_info.get("matricule") or "").strip()
                matched_id = matricule_info.get("matched_student_id")
                existing = None
                if matched_id is not None:
                    matched_uuid = _parse_uuid(matched_id)
                    if matched_uuid is not None:
                        existing = db.query(Etudiant).filter(Etudiant.id == matched_uuid).first()
                if existing is None and matricule:
                    existing = db.query(Etudiant).filter(Etudiant.matricule == matricule).first()

                if existing:
                    existing.nom = nom
                    existing.prenom = prenom
                    if matricule and existing.matricule != matricule:
                        owner = db.query(Etudiant).filter(Etudiant.matricule == matricule).first()
                        if owner is None or owner.id == existing.id:
                            existing.matricule = matricule
                    apply_student_search_keys(existing)
                    if item.get("sexe") is not None:
                        existing.sexe = item.get("sexe")
                    if item.get("lieu_naissance") is not None:
                        existing.lieu_naissance = item.get("lieu_naissance")
                    if item.get("date_naissance"):
                        existing.date_naissance = _parse_date(item.get("date_naissance"))
                    db.flush()
                    db.refresh(existing)
                    student_id = existing.id
                    action = "updated"
                else:
                    created = Etudiant(
                        nom=nom,
                        prenom=prenom,
                        matricule=matricule,
                        sexe=item.get("sexe"),
                        lieu_naissance=item.get("lieu_naissance"),
                        date_naissance=_parse_date(item.get("date_naissance")),
                    )
                    apply_student_search_keys(created)
                    db.add(created)
                    db.flush()
                    db.refresh(created)
                    student_id = created.id
                    action = "created"

                lifecycle = apply_matricule_lifecycle_rules(
                    db,
                    student_id=student_id,
                    provided_matricule=item.get("matricule"),
                    context={"source": "verify_students_save", "annee_univ": annee_univ},
                )

                final_student = db.query(Etudiant).filter(Etudiant.id == student_id).first()
                final_matricule = final_student.matricule if final_student else matricule

                name_conflicts = (
                    record_same_name_conflicts(
                        db,
                        student=final_student,
                        context={"source": "verify_students_save"},
                    )
                    if final_student
                    else []
                )

            saved_items.append(
                {
                    "index": index,
                    "status": "ok",
                    "action": action,
                    "student_id": str(student_id),
                    "nom": nom,
                    "prenom": prenom,
                    "matricule": final_matricule,
                    "matricule_source": matricule_info.get("source"),
                    "needs_matricule_review": matricule_info.get("needs_review", False),
                    "pending_case": matricule_info.get("pending_case"),
                    "conflict": matricule_info.get("conflict"),
                    "name_conflicts": name_conflicts,
                    "matricule_lifecycle": lifecycle,
                }
            )
        except Exception as exc:
            failed_items.append(
                {
                    "index": index,
                    "status": "failed",
                    "error": str(exc),
                    "student": item,
                }
            )

    return {
        "annee_univ": annee_univ,
        "total_students": len(students),
        "saved_count": len(saved_items),
        "failed_count": len(failed_items),
        "saved": saved_items,
        "failed": failed_items,
    }


@app.post("/verify/validation-record/save")
async def save_validation_record(payload: dict = Body(...)) -> dict:
    record = payload.get("record")
    if not isinstance(record, dict) or not record:
        raise HTTPException(status_code=400, detail="Payload must contain a non-empty record object")

    enriched_payload = dict(payload)
    record_id = str(payload.get("record_id") or record.get("id") or "").strip()
    if record_id:
        internal_record = _find_completed_record_by_id(record_id)
        if internal_record:
            enriched_payload["_internal_completed_record"] = internal_record

    source = str(payload.get("source") or "").strip().lower()
    allow_db_write = source == "validation_submit"
    snapshot_updated = _upsert_completed_record_snapshot(record_id, record) if record_id else False

    result: dict[str, Any] = {
        "saved_students": 0,
        "saved_resultats": 0,
        "created_or_updated": {},
        "student_report": [],
    }
    db_sync_error: str | None = None

    if not allow_db_write:
        db_sync_error = "Database write skipped (source must be 'validation_submit')."
    elif _db_writes_enabled():
        try:
            with get_session() as db:
                result = persist_validation_record(db, enriched_payload)
        except Exception as exc:
            logger.exception("Validation DB sync failed for record_id=%s: %s", record_id or "unknown", exc)
            db_sync_error = str(exc)
    else:
        db_sync_error = "Database writes are disabled (ALLOW_DB_WRITES=false); record snapshot still updated."

    result["record_id"] = record_id or None
    result["snapshot_updated"] = snapshot_updated
    if db_sync_error:
        result["db_sync_error"] = db_sync_error
        result["db_sync_status"] = "failed_or_disabled"
    else:
        result["db_sync_status"] = "ok"

    return result


@app.get("/matricules/pending/check")
async def check_pending_matricules() -> dict:
    with get_session() as db:
        report = check_pending_cases_against_database(db)
    return report


@app.post("/matricules/pending/apply")
async def apply_pending_matricules(preview: bool = Query(True)) -> dict:
    if not preview and not _db_writes_enabled():
        raise HTTPException(
            status_code=403,
            detail="Database writes are disabled for testing. Use preview=true or set ALLOW_DB_WRITES=true.",
        )

    with get_session() as db:
        report = apply_pending_matricule_reconciliation(db, preview=preview)
    return report


@app.get("/matricules/pending/conflicts")
async def get_pending_matricule_conflicts() -> dict:
    with get_session() as db:
        report = apply_pending_matricule_reconciliation(db, preview=True)

    return {
        "total_pending": report.get("total_pending", 0),
        "conflicts_count": report.get("conflicts_count", 0),
        "conflicts": report.get("conflicts", []),
    }


@app.post("/matricules/generate")
async def generate_matricule_candidate(payload: dict = Body(default={})) -> dict:
    raw_year = str((payload or {}).get("year_token") or "").strip()
    year_token = raw_year or datetime.utcnow().strftime("%y")
    if not re.fullmatch(r"\d{2}", year_token):
        raise HTTPException(status_code=400, detail="year_token must be a 2-digit value like '26'")

    with get_session() as db:
        try:
            matricule = _next_available_permanent_matricule(db, yy=year_token)
        except RuntimeError as exc:
            raise HTTPException(status_code=500, detail=str(exc)) from exc

    return {
        "status": "ok",
        "matricule": matricule,
        "year_token": year_token,
    }


@app.get("/matricules/conflicts")
async def get_matricule_conflicts(status: str = Query(default="open")) -> dict:
    status_value = str(status or "").strip().lower()
    filtered_status = None if status_value in {"", "all"} else status_value

    with get_session() as db:
        rows = list_matricule_conflicts(db, status=filtered_status)

        enriched: list[dict[str, Any]] = []
        for row in rows:
            candidate_id = row.get("candidate_student_id")
            owner_id = row.get("owner_student_id")

            candidate_uuid = _parse_uuid(candidate_id)
            owner_uuid = _parse_uuid(owner_id)

            candidate_student = (
                db.query(Etudiant).filter(Etudiant.id == candidate_uuid).first()
                if candidate_uuid
                else None
            )
            owner_student = (
                db.query(Etudiant).filter(Etudiant.id == owner_uuid).first()
                if owner_uuid
                else None
            )

            enriched.append(
                {
                    **row,
                    "candidate_student": _build_students_main_row(candidate_student) if candidate_student else row.get("candidate_student"),
                    "owner_student": _build_students_main_row(owner_student) if owner_student else row.get("owner_student"),
                }
            )

    return {
        "count": len(enriched),
        "conflicts": enriched,
    }


@app.get("/matricules/conflicts/{conflict_id}")
async def get_matricule_conflict_detail(conflict_id: str) -> dict:
    with get_session() as db:
        conflict = get_matricule_conflict_by_id(db, conflict_id)
        if not conflict:
            raise HTTPException(status_code=404, detail="Matricule conflict not found")

        candidate_id = conflict.get("candidate_student_id")
        owner_id = conflict.get("owner_student_id")

        candidate_uuid = _parse_uuid(candidate_id)
        owner_uuid = _parse_uuid(owner_id)

        candidate_student = (
            db.query(Etudiant)
            .options(
                selectinload(Etudiant.inscriptions)
                .selectinload(Inscription.formation)
                .selectinload(Formation.programme),
                selectinload(Etudiant.inscriptions)
                .selectinload(Inscription.formation)
                .selectinload(Formation.annee_universitaire),
                selectinload(Etudiant.inscriptions).selectinload(Inscription.groupe),
                selectinload(Etudiant.inscriptions)
                .selectinload(Inscription.periodes)
                .selectinload(InscriptionPeriode.periode_programme),
                selectinload(Etudiant.inscriptions)
                .selectinload(Inscription.periodes)
                .selectinload(InscriptionPeriode.resultats)
                .selectinload(Resultat.module)
                .selectinload(Module.matiere),
            )
            .filter(Etudiant.id == candidate_uuid)
            .first()
            if candidate_uuid
            else None
        )

        owner_student = (
            db.query(Etudiant)
            .options(
                selectinload(Etudiant.inscriptions)
                .selectinload(Inscription.formation)
                .selectinload(Formation.programme),
                selectinload(Etudiant.inscriptions)
                .selectinload(Inscription.formation)
                .selectinload(Formation.annee_universitaire),
                selectinload(Etudiant.inscriptions).selectinload(Inscription.groupe),
                selectinload(Etudiant.inscriptions)
                .selectinload(Inscription.periodes)
                .selectinload(InscriptionPeriode.periode_programme),
                selectinload(Etudiant.inscriptions)
                .selectinload(Inscription.periodes)
                .selectinload(InscriptionPeriode.resultats)
                .selectinload(Resultat.module)
                .selectinload(Module.matiere),
            )
            .filter(Etudiant.id == owner_uuid)
            .first()
            if owner_uuid
            else None
        )

    return {
        "conflict": conflict,
        "candidate_profile": _build_student_profile(candidate_student) if candidate_student else None,
        "owner_profile": _build_student_profile(owner_student) if owner_student else None,
    }


@app.post("/matricules/conflicts/{conflict_id}/choose-matricule")
async def resolve_matricule_conflict_choose(conflict_id: str, payload: dict = Body(...)) -> dict:
    if not _db_writes_enabled():
        raise HTTPException(
            status_code=403,
            detail="Database writes are disabled for testing. Set ALLOW_DB_WRITES=true to enable this endpoint.",
        )

    target_student_id = _parse_uuid(payload.get("target_student_id"))
    selected_matricule = str(payload.get("selected_matricule") or "").strip()
    if not target_student_id:
        raise HTTPException(status_code=400, detail="target_student_id is required")
    if not selected_matricule:
        raise HTTPException(status_code=400, detail="selected_matricule is required")

    with get_session() as db:
        conflict = get_matricule_conflict_by_id(db, conflict_id)
        if not conflict:
            raise HTTPException(status_code=404, detail="Matricule conflict not found")
        if str(conflict.get("status") or "").lower() != "open":
            raise HTTPException(status_code=409, detail="Matricule conflict is already resolved")

        result = choose_student_matricule(
            db,
            student_id=target_student_id,
            selected_matricule=selected_matricule,
        )

        resolved = resolve_matricule_conflict_case(
            db,
            conflict_id,
            resolution={
                "type": "choose_matricule",
                "target_student_id": str(target_student_id),
                "selected_matricule": selected_matricule,
                "result": result,
            },
        )

    return {
        "status": "ok",
        "result": result,
        "resolved_conflict": resolved,
    }


@app.post("/matricules/conflicts/{conflict_id}/merge")
async def resolve_matricule_conflict_merge(conflict_id: str, payload: dict = Body(...)) -> dict:
    if not _db_writes_enabled():
        raise HTTPException(
            status_code=403,
            detail="Database writes are disabled for testing. Set ALLOW_DB_WRITES=true to enable this endpoint.",
        )

    with get_session() as db:
        conflict = get_matricule_conflict_by_id(db, conflict_id)
        if not conflict:
            raise HTTPException(status_code=404, detail="Matricule conflict not found")
        if str(conflict.get("status") or "").lower() != "open":
            raise HTTPException(status_code=409, detail="Matricule conflict is already resolved")

        default_source_id = _parse_uuid(conflict.get("candidate_student_id"))
        default_target_id = _parse_uuid(conflict.get("owner_student_id"))

        source_student_id = _parse_uuid(payload.get("source_student_id") or default_source_id)
        target_student_id = _parse_uuid(payload.get("target_student_id") or default_target_id)
        selected_matricule = str(payload.get("selected_matricule") or "").strip() or None

        if not source_student_id or not target_student_id:
            raise HTTPException(status_code=400, detail="source_student_id and target_student_id are required")
        if source_student_id == target_student_id:
            raise HTTPException(status_code=400, detail="source_student_id and target_student_id must be different")

        merge_result = merge_students(
            db,
            source_student_id=source_student_id,
            target_student_id=target_student_id,
        )

        choose_result = None
        if selected_matricule:
            choose_result = choose_student_matricule(
                db,
                student_id=target_student_id,
                selected_matricule=selected_matricule,
            )

        resolved = resolve_matricule_conflict_case(
            db,
            conflict_id,
            resolution={
                "type": "merge",
                "source_student_id": str(source_student_id),
                "target_student_id": str(target_student_id),
                "selected_matricule": selected_matricule,
                "merge_result": merge_result,
                "choose_result": choose_result,
            },
        )

    return {
        "status": "ok",
        "merge_result": merge_result,
        "choose_result": choose_result,
        "resolved_conflict": resolved,
    }


@app.post("/matricules/conflicts/{conflict_id}/keep-separate")
async def resolve_matricule_conflict_keep_separate(conflict_id: str, payload: dict = Body(default={})) -> dict:
    if not _db_writes_enabled():
        raise HTTPException(
            status_code=403,
            detail="Database writes are disabled for testing. Set ALLOW_DB_WRITES=true to enable this endpoint.",
        )

    note = str((payload or {}).get("note") or "").strip() or None

    with get_session() as db:
        conflict = get_matricule_conflict_by_id(db, conflict_id)
        if not conflict:
            raise HTTPException(status_code=404, detail="Matricule conflict not found")
        if str(conflict.get("status") or "").lower() != "open":
            raise HTTPException(status_code=409, detail="Matricule conflict is already resolved")

        resolved = resolve_matricule_conflict_case(
            db,
            conflict_id,
            resolution={
                "type": "keep_separate",
                "note": note,
            },
        )

    return {
        "status": "ok",
        "resolved_conflict": resolved,
    }


@app.post("/students/suggestions")
async def suggest_students(payload: dict = Body(...)) -> dict:
    nom = (payload.get("nom") or "").strip()
    prenom = (payload.get("prenom") or "").strip()
    matricule = (payload.get("matricule") or "").strip() or None
    limit = int(payload.get("limit") or 5)

    if not nom and not prenom and not matricule:
        raise HTTPException(
            status_code=400,
            detail="Provide at least one of nom, prenom, or matricule",
        )

    try:
        with get_session() as db:
            try:
                result = suggest_student_candidates(
                    db,
                    nom=nom,
                    prenom=prenom,
                    matricule=matricule,
                    limit=limit,
                )
            except Exception as exc:
                logger.exception("Advanced student suggestion failed, using fallback search: %s", exc)
                db.rollback()
                result = _simple_student_suggestions(
                    db,
                    nom=nom,
                    prenom=prenom,
                    matricule=matricule,
                    limit=limit,
                )
    except Exception as exc:
        logger.exception("Student suggestion endpoint hard failure, returning safe empty response: %s", exc)
        result = {
            "query": {
                "nom": nom,
                "prenom": prenom,
                "matricule": matricule,
            },
            "total_candidates_considered": 0,
            "suggestions": [],
            "mode": "safe-empty",
        }

    return result


@app.post("/students/suggestions/confirm")
async def confirm_student_suggestion(payload: dict = Body(...)) -> dict:
    selected_student_id = _parse_uuid(payload.get("selected_student_id"))
    searched_nom = (payload.get("searched_nom") or "").strip()
    searched_prenom = (payload.get("searched_prenom") or "").strip()
    searched_matricule = (payload.get("searched_matricule") or "").strip() or None
    result_count = int(payload.get("result_count") or 0)

    if selected_student_id is None:
        raise HTTPException(status_code=400, detail="selected_student_id must be a valid UUID")
    if not searched_nom and not searched_prenom and not searched_matricule:
        raise HTTPException(
            status_code=400,
            detail="Provide searched_nom/searched_prenom/searched_matricule for learning",
        )

    try:
        with get_session() as db:
            result = register_selected_suggestion(
                db,
                selected_student_id=selected_student_id,
                searched_nom=searched_nom,
                searched_prenom=searched_prenom,
                searched_matricule=searched_matricule,
                result_count=result_count,
            )
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    return result


@app.post("/students/search-index/rebuild")
async def rebuild_students_search_index(batch_size: int = Query(default=500, ge=50, le=5000)) -> dict:
    if not _db_writes_enabled():
        raise HTTPException(
            status_code=403,
            detail="Database writes are disabled for testing. Set ALLOW_DB_WRITES=true to enable this endpoint.",
        )

    with get_session() as db:
        result = rebuild_student_search_keys(db, batch_size=batch_size)

    return {
        "status": "ok",
        **result,
    }


@app.get("/database/tables")
async def list_database_tables(include_empty: bool = Query(default=True)) -> dict:
    schema = inspect(engine)
    table_names = sorted(schema.get_table_names())
    items: list[dict[str, Any]] = []

    with engine.connect() as conn:
        for table_name in table_names:
            columns = schema.get_columns(table_name)
            primary_key = schema.get_pk_constraint(table_name).get("constrained_columns") or []
            row_count = int(
                conn.execute(text(f"SELECT COUNT(*) FROM {_quote_identifier(table_name)}")).scalar() or 0
            )

            if not include_empty and row_count == 0:
                continue

            items.append(
                {
                    "name": table_name,
                    "row_count": row_count,
                    "column_count": len(columns),
                    "columns": [str(column.get("name") or "") for column in columns],
                    "primary_key": [str(column) for column in primary_key],
                }
            )

    return {"count": len(items), "items": items}


@app.get("/database/tables/{table_name}/rows")
async def list_database_table_rows(
    table_name: str,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=200),
    q: str | None = Query(default=None),
    sort_by: str | None = Query(default=None),
    sort_dir: str = Query(default="asc"),
) -> dict:
    schema = inspect(engine)
    table_names = set(schema.get_table_names())
    if table_name not in table_names:
        raise HTTPException(status_code=404, detail="Table not found")

    columns_meta = schema.get_columns(table_name)
    columns = [str(col.get("name") or "") for col in columns_meta if str(col.get("name") or "")]
    if not columns:
        return {
            "table": table_name,
            "count": 0,
            "page": page,
            "page_size": page_size,
            "total_pages": 0,
            "has_next": False,
            "has_prev": False,
            "columns": [],
            "items": [],
        }

    primary_key = schema.get_pk_constraint(table_name).get("constrained_columns") or []
    fallback_sort = primary_key[0] if primary_key else columns[0]
    sort_column = sort_by if sort_by in columns else fallback_sort
    sort_direction = "DESC" if str(sort_dir).strip().lower() == "desc" else "ASC"

    params: dict[str, Any] = {}
    where_sql = ""
    search_term = (q or "").strip()
    if search_term:
        conditions = [f"CAST({_quote_identifier(column)} AS TEXT) LIKE :q" for column in columns]
        where_sql = " WHERE " + " OR ".join(conditions)
        params["q"] = f"%{search_term}%"

    quoted_table = _quote_identifier(table_name)
    quoted_columns = ", ".join(_quote_identifier(column) for column in columns)

    count_stmt = text(f"SELECT COUNT(*) FROM {quoted_table}{where_sql}")
    data_stmt = text(
        f"SELECT {quoted_columns} FROM {quoted_table}{where_sql} "
        f"ORDER BY {_quote_identifier(sort_column)} {sort_direction} "
        "LIMIT :limit OFFSET :offset"
    )

    offset = (page - 1) * page_size
    with engine.connect() as conn:
        total_rows = int(conn.execute(count_stmt, params).scalar() or 0)

        query_params = dict(params)
        query_params.update({"limit": page_size, "offset": offset})
        rows = conn.execute(data_stmt, query_params).mappings().all()

    items = [{key: _serialize_db_value(value) for key, value in row.items()} for row in rows]
    total_pages = ((total_rows - 1) // page_size) + 1 if total_rows > 0 else 0

    return {
        "table": table_name,
        "count": total_rows,
        "page": page,
        "page_size": page_size,
        "total_pages": total_pages,
        "has_next": page < total_pages,
        "has_prev": page > 1,
        "sort_by": sort_column,
        "sort_dir": sort_direction.lower(),
        "query": search_term,
        "columns": [
            {
                "name": str(col.get("name") or ""),
                "type": str(col.get("type") or ""),
                "nullable": bool(col.get("nullable", True)),
            }
            for col in columns_meta
        ],
        "items": items,
    }


def _collect_pk_ids(items: list[Any], pk_column: str = "id") -> tuple[list[UUID], int, int]:
    ids: list[UUID] = []
    skipped_missing_pk = 0
    skipped_invalid_items = 0

    for item in items:
        if not isinstance(item, dict):
            skipped_invalid_items += 1
            continue
        raw_id = item.get(pk_column)
        if raw_id is None:
            skipped_missing_pk += 1
            continue
        parsed = _parse_uuid(raw_id)
        if parsed is None:
            skipped_invalid_items += 1
            continue
        ids.append(parsed)

    unique_ids = list(dict.fromkeys(ids))
    return unique_ids, skipped_missing_pk, skipped_invalid_items


def _delete_formation_dependencies(db, formation_ids: list[UUID]) -> dict[str, int]:
    if not formation_ids:
        return {
            "inscriptions_deleted": 0,
            "inscription_periodes_deleted": 0,
            "resultats_deleted": 0,
            "groupes_deleted": 0,
            "orphan_students_deleted": 0,
        }

    inscription_ids = [row[0] for row in db.query(Inscription.id).filter(Inscription.formation_id.in_(formation_ids)).all()]
    student_ids = [row[0] for row in db.query(Inscription.etudiant_id).filter(Inscription.formation_id.in_(formation_ids)).all()]
    inscription_periode_ids = (
        [row[0] for row in db.query(InscriptionPeriode.id).filter(InscriptionPeriode.inscription_id.in_(inscription_ids)).all()]
        if inscription_ids
        else []
    )

    resultats_deleted = (
        int(db.query(Resultat).filter(Resultat.inscriptionPer_id.in_(inscription_periode_ids)).delete(synchronize_session=False))
        if inscription_periode_ids
        else 0
    )
    inscription_periodes_deleted = (
        int(db.query(InscriptionPeriode).filter(InscriptionPeriode.inscription_id.in_(inscription_ids)).delete(synchronize_session=False))
        if inscription_ids
        else 0
    )
    inscriptions_deleted = (
        int(db.query(Inscription).filter(Inscription.id.in_(inscription_ids)).delete(synchronize_session=False))
        if inscription_ids
        else 0
    )
    groupes_deleted = int(db.query(Groupe).filter(Groupe.formation_id.in_(formation_ids)).delete(synchronize_session=False))

    orphan_students_deleted = 0
    for student_id in {item for item in student_ids if item is not None}:
        still_has_inscriptions = db.query(Inscription.id).filter(Inscription.etudiant_id == student_id).first()
        if still_has_inscriptions:
            continue
        deleted = int(db.query(Etudiant).filter(Etudiant.id == student_id).delete(synchronize_session=False))
        orphan_students_deleted += deleted

    return {
        "inscriptions_deleted": inscriptions_deleted,
        "inscription_periodes_deleted": inscription_periodes_deleted,
        "resultats_deleted": resultats_deleted,
        "groupes_deleted": groupes_deleted,
        "orphan_students_deleted": orphan_students_deleted,
    }


@app.delete("/database/tables/{table_name}/rows")
async def delete_database_table_rows(
    table_name: str,
    payload: dict = Body(...),
    cascade: bool = Query(default=False),
) -> dict:
    schema = inspect(engine)
    table_names = set(schema.get_table_names())
    if table_name not in table_names:
        raise HTTPException(status_code=404, detail="Table not found")

    items = payload.get("items")
    if not isinstance(items, list) or not items:
        raise HTTPException(status_code=400, detail="Payload must contain a non-empty 'items' list")

    primary_key = schema.get_pk_constraint(table_name).get("constrained_columns") or []
    if not primary_key:
        raise HTTPException(
            status_code=400,
            detail=f"Table '{table_name}' cannot be deleted from browser because it has no primary key",
        )

    metadata = MetaData()
    table = Table(table_name, metadata, autoload_with=engine)
    pk_columns = [column for column in primary_key if column in table.c]
    if not pk_columns:
        raise HTTPException(
            status_code=400,
            detail=f"Primary key columns for table '{table_name}' were not resolved",
        )

    if cascade and table_name in {"annee_universitaire", "formation", "programme"}:
        target_ids, skipped_missing_pk, skipped_invalid_items = _collect_pk_ids(items, pk_column="id")
        deleted_count = 0
        cascade_report = {
            "inscriptions_deleted": 0,
            "inscription_periodes_deleted": 0,
            "resultats_deleted": 0,
            "groupes_deleted": 0,
            "orphan_students_deleted": 0,
            "formations_deleted": 0,
        }

        try:
            with get_session() as db:
                formation_ids: list[UUID] = []

                if table_name == "formation":
                    formation_ids = target_ids
                elif table_name == "annee_universitaire":
                    formation_ids = [row[0] for row in db.query(Formation.id).filter(Formation.annee_univ_id.in_(target_ids)).all()]
                elif table_name == "programme":
                    formation_ids = [row[0] for row in db.query(Formation.id).filter(Formation.programme_id.in_(target_ids)).all()]

                dep = _delete_formation_dependencies(db, formation_ids)
                for key, value in dep.items():
                    cascade_report[key] += int(value)

                if formation_ids:
                    cascade_report["formations_deleted"] += int(
                        db.query(Formation).filter(Formation.id.in_(formation_ids)).delete(synchronize_session=False)
                    )

                if table_name == "annee_universitaire":
                    deleted_count = int(
                        db.query(AnneeUniversitaire).filter(AnneeUniversitaire.id.in_(target_ids)).delete(synchronize_session=False)
                    )
                elif table_name == "formation":
                    deleted_count = int(cascade_report["formations_deleted"])
                else:
                    deleted_count = int(
                        db.query(Programme).filter(Programme.id.in_(target_ids)).delete(synchronize_session=False)
                    )
        except IntegrityError as exc:
            raise HTTPException(
                status_code=409,
                detail=f"Cascade delete failed for '{table_name}' due to related records",
            ) from exc

        return {
            "status": "ok",
            "table": table_name,
            "requested_count": len(items),
            "deleted_count": deleted_count,
            "skipped_missing_pk": skipped_missing_pk,
            "skipped_invalid_items": skipped_invalid_items,
            "primary_key": pk_columns,
            "cascade": True,
            "cascade_report": cascade_report,
        }

    deleted_count = 0
    skipped_missing_pk = 0
    skipped_invalid_items = 0

    try:
        with engine.begin() as conn:
            for item in items:
                if not isinstance(item, dict):
                    skipped_invalid_items += 1
                    continue

                if any(item.get(column) is None for column in pk_columns):
                    skipped_missing_pk += 1
                    continue

                predicates = [table.c[column] == item.get(column) for column in pk_columns]
                stmt = sa_delete(table).where(and_(*predicates))
                result = conn.execute(stmt)
                deleted_count += int(result.rowcount or 0)
    except IntegrityError as exc:
        raise HTTPException(
            status_code=409,
            detail=f"Cannot delete rows from '{table_name}' due to related records",
        ) from exc

    return {
        "status": "ok",
        "table": table_name,
        "requested_count": len(items),
        "deleted_count": deleted_count,
        "skipped_missing_pk": skipped_missing_pk,
        "skipped_invalid_items": skipped_invalid_items,
        "primary_key": pk_columns,
        "cascade": False,
    }


@app.get("/database/programmes")
async def list_programmes(q: str | None = Query(default=None)) -> dict:
    with get_session() as db:
        query = (
            db.query(Programme)
            .options(selectinload(Programme.formations), selectinload(Programme.periodes))
            .order_by(Programme.code.asc(), Programme.titre.asc())
        )
        if q:
            pattern = f"%{q.strip().lower()}%"
            query = query.filter(
                func.lower(Programme.code).like(pattern) | func.lower(Programme.titre).like(pattern)
            )
        items = [_serialize_programme(programme) for programme in query.all()]

    return {"count": len(items), "items": items}


@app.post("/database/programmes")
async def create_programme(payload: dict = Body(...)) -> dict:
    code = str(payload.get("code") or "").strip().upper()
    title = str(payload.get("title") or "").strip()
    doctorat = _as_bool(payload.get("doctorat"))

    if not code or not title:
        raise HTTPException(status_code=400, detail="code and title are required")

    try:
        with get_session() as db:
            existing = db.query(Programme).filter(Programme.code == code).first()
            if existing:
                raise HTTPException(status_code=409, detail="A programme with this code already exists")

            programme = Programme(code=code, titre=title, doctorat=1 if doctorat else 0)
            db.add(programme)
            db.flush()
            db.refresh(programme)
            db.refresh(programme, attribute_names=["formations", "periodes"])
            item = _serialize_programme(programme)
    except IntegrityError as exc:
        raise HTTPException(status_code=409, detail="Unable to create programme") from exc

    return {"status": "ok", "item": item}


@app.put("/database/programmes/{programme_id}")
async def update_programme(programme_id: str, payload: dict = Body(...)) -> dict:
    programme_uuid = _parse_uuid(programme_id)
    if programme_uuid is None:
        raise HTTPException(status_code=400, detail="programme_id must be a valid UUID")
    code = str(payload.get("code") or "").strip().upper()
    title = str(payload.get("title") or "").strip()
    doctorat = _as_bool(payload.get("doctorat"))

    if not code or not title:
        raise HTTPException(status_code=400, detail="code and title are required")

    try:
        with get_session() as db:
            programme = (
                db.query(Programme)
                .options(selectinload(Programme.formations), selectinload(Programme.periodes))
                .filter(Programme.id == programme_uuid)
                .first()
            )
            if not programme:
                raise HTTPException(status_code=404, detail="Programme not found")

            duplicate = db.query(Programme).filter(Programme.code == code, Programme.id != programme_uuid).first()
            if duplicate:
                raise HTTPException(status_code=409, detail="Another programme already uses this code")

            programme.code = code
            programme.titre = title
            programme.doctorat = 1 if doctorat else 0
            db.flush()
            db.refresh(programme)
            item = _serialize_programme(programme)
    except IntegrityError as exc:
        raise HTTPException(status_code=409, detail="Unable to update programme") from exc

    return {"status": "ok", "item": item}


@app.delete("/database/programmes/{programme_id}")
async def delete_programme(programme_id: str) -> dict:
    programme_uuid = _parse_uuid(programme_id)
    if programme_uuid is None:
        raise HTTPException(status_code=400, detail="programme_id must be a valid UUID")
    with get_session() as db:
        programme = (
            db.query(Programme)
            .options(selectinload(Programme.formations), selectinload(Programme.periodes))
            .filter(Programme.id == programme_uuid)
            .first()
        )
        if not programme:
            raise HTTPException(status_code=404, detail="Programme not found")

        if programme.formations:
            raise HTTPException(
                status_code=409,
                detail="Programme cannot be deleted because it is linked to formations",
            )

        db.delete(programme)

    return {"status": "ok", "deleted_id": str(programme_uuid)}


@app.get("/database/matieres")
async def list_matieres(q: str | None = Query(default=None)) -> dict:
    with get_session() as db:
        query = (
            db.query(Matiere)
            .options(selectinload(Matiere.modules).selectinload(Module.periode))
            .order_by(Matiere.code.asc(), Matiere.title.asc())
        )
        if q:
            pattern = f"%{q.strip().lower()}%"
            query = query.filter(
                func.lower(Matiere.code).like(pattern) | func.lower(Matiere.title).like(pattern)
            )
        items = [_serialize_matiere(matiere) for matiere in query.all()]

    return {"count": len(items), "items": items}


@app.post("/database/matieres")
async def create_matiere(payload: dict = Body(...)) -> dict:
    code = str(payload.get("code") or "").strip().upper()
    title = str(payload.get("title") or "").strip()
    coefficient_raw = payload.get("coefficient")

    if not code or not title:
        raise HTTPException(status_code=400, detail="code and title are required")

    try:
        coefficient = float(coefficient_raw)
    except (TypeError, ValueError) as exc:
        raise HTTPException(status_code=400, detail="coefficient must be a number") from exc

    if coefficient <= 0:
        raise HTTPException(status_code=400, detail="coefficient must be greater than 0")

    try:
        with get_session() as db:
            existing = (
                db.query(Matiere)
                .filter(Matiere.code == code, Matiere.title == title, Matiere.coefficient == coefficient)
                .first()
            )
            if existing:
                raise HTTPException(status_code=409, detail="This matiere already exists")

            matiere = Matiere(code=code, title=title, coefficient=coefficient)
            db.add(matiere)
            db.flush()
            db.refresh(matiere)
            db.refresh(matiere, attribute_names=["modules"])
            item = _serialize_matiere(matiere)
    except IntegrityError as exc:
        raise HTTPException(status_code=409, detail="Unable to create matiere") from exc

    return {"status": "ok", "item": item}


@app.put("/database/matieres/{matiere_id}")
async def update_matiere(matiere_id: str, payload: dict = Body(...)) -> dict:
    matiere_uuid = _parse_uuid(matiere_id)
    if matiere_uuid is None:
        raise HTTPException(status_code=400, detail="matiere_id must be a valid UUID")
    code = str(payload.get("code") or "").strip().upper()
    title = str(payload.get("title") or "").strip()
    coefficient_raw = payload.get("coefficient")

    if not code or not title:
        raise HTTPException(status_code=400, detail="code and title are required")

    try:
        coefficient = float(coefficient_raw)
    except (TypeError, ValueError) as exc:
        raise HTTPException(status_code=400, detail="coefficient must be a number") from exc

    if coefficient <= 0:
        raise HTTPException(status_code=400, detail="coefficient must be greater than 0")

    try:
        with get_session() as db:
            matiere = (
                db.query(Matiere)
                .options(selectinload(Matiere.modules).selectinload(Module.periode))
                .filter(Matiere.id == matiere_uuid)
                .first()
            )
            if not matiere:
                raise HTTPException(status_code=404, detail="Matiere not found")

            duplicate = (
                db.query(Matiere)
                .filter(
                    Matiere.id != matiere_uuid,
                    Matiere.code == code,
                    Matiere.title == title,
                    Matiere.coefficient == coefficient,
                )
                .first()
            )
            if duplicate:
                raise HTTPException(status_code=409, detail="Another matiere already uses these values")

            matiere.code = code
            matiere.title = title
            matiere.coefficient = coefficient
            db.flush()
            db.refresh(matiere)
            item = _serialize_matiere(matiere)
    except IntegrityError as exc:
        raise HTTPException(status_code=409, detail="Unable to update matiere") from exc

    return {"status": "ok", "item": item}


@app.delete("/database/matieres/{matiere_id}")
async def delete_matiere(matiere_id: str) -> dict:
    matiere_uuid = _parse_uuid(matiere_id)
    if matiere_uuid is None:
        raise HTTPException(status_code=400, detail="matiere_id must be a valid UUID")
    with get_session() as db:
        matiere = (
            db.query(Matiere)
            .options(selectinload(Matiere.modules))
            .filter(Matiere.id == matiere_uuid)
            .first()
        )
        if not matiere:
            raise HTTPException(status_code=404, detail="Matiere not found")

        if matiere.modules:
            raise HTTPException(
                status_code=409,
                detail="Matiere cannot be deleted because it is linked to modules",
            )

        db.delete(matiere)

    return {"status": "ok", "deleted_id": str(matiere_uuid)}


@app.get("/exports/filters")
async def export_filters(
    programme_code: str | None = Query(default=None),
    academic_year: str | None = Query(default=None),
    annee_etude: str | None = Query(default=None),
) -> dict[str, Any]:
    programme_value = str(programme_code or "").strip().lower() or None
    academic_value = str(academic_year or "").strip().lower() or None
    annee_value = str(annee_etude or "").strip().lower() or None

    def _matches_programme(formation: Formation | None, expected: str | None) -> bool:
        if not expected:
            return True
        programme = formation.programme if formation else None
        code = str(programme.code or "").strip().lower() if programme else ""
        return code == expected

    def _matches_academic_year(formation: Formation | None, expected: str | None) -> bool:
        if not expected:
            return True
        annee_univ = formation.annee_universitaire if formation else None
        label = str(annee_univ.annee or "").strip().lower() if annee_univ else ""
        range_label = _format_academic_year(annee_univ).strip().lower() if annee_univ else ""
        return expected in {label, range_label}

    def _matches_annee_etude(formation: Formation | None, expected: str | None) -> bool:
        if not expected:
            return True
        annee_univ = formation.annee_universitaire if formation else None
        label = str(annee_univ.annee or "").strip().lower() if annee_univ else ""
        return expected in label

    with get_session() as db:
        formations = (
            db.query(Formation)
            .options(selectinload(Formation.programme), selectinload(Formation.annee_universitaire))
            .all()
        )

        programme_candidates = [
            formation
            for formation in formations
            if _matches_academic_year(formation, academic_value)
            and _matches_annee_etude(formation, annee_value)
        ]
        academic_candidates = [
            formation
            for formation in formations
            if _matches_programme(formation, programme_value)
            and _matches_annee_etude(formation, annee_value)
        ]
        annee_candidates = [
            formation
            for formation in formations
            if _matches_programme(formation, programme_value)
            and _matches_academic_year(formation, academic_value)
        ]

        programme_map: dict[str, str] = {}
        for formation in programme_candidates:
            programme = formation.programme
            if not programme:
                continue
            code = str(programme.code or "").strip()
            title = str(programme.titre or "").strip()
            if not code:
                continue
            if code not in programme_map:
                programme_map[code] = title

        programme_items = [
            {"code": code, "title": programme_map[code]}
            for code in sorted(programme_map.keys())
        ]

        academic_years: list[str] = []
        annee_etudes: list[str] = []
        seen_years: set[str] = set()
        seen_etudes: set[str] = set()

        for formation in academic_candidates:
            annee_univ = formation.annee_universitaire
            range_label = _format_academic_year(annee_univ)
            if range_label and range_label != "N/A" and range_label not in seen_years:
                seen_years.add(range_label)
                academic_years.append(range_label)

        for formation in annee_candidates:
            annee_univ = formation.annee_universitaire
            label = str(annee_univ.annee or "").strip() if annee_univ else ""
            if label and label not in seen_etudes:
                seen_etudes.add(label)
                annee_etudes.append(label)

        def _annee_sort_key(value: str) -> tuple[int, int, str]:
            match = re.search(r"\d+", value)
            if match:
                return (0, int(match.group(0)), value)
            return (1, 0, value)

        academic_years.sort(key=_annee_sort_key)
        annee_etudes.sort(key=_annee_sort_key)

    return {
        "status": "ok",
        "programmes": programme_items,
        "academic_years": academic_years,
        "annee_etudes": annee_etudes,
    }


@app.post("/exports/matieres")
async def export_matieres_file(payload: dict = Body(default_factory=dict)) -> dict:
    exports_root = PROJECT_ROOT / "tmp" / "exports"
    programme_code = str(payload.get("programme_code") or "").strip() or None
    academic_year = str(payload.get("academic_year") or "").strip() or None
    annee_etude = str(payload.get("annee_etude") or "").strip() or None
    try:
        with get_session() as db:
            export_meta = export_matieres_excel(
                db,
                output_dir=exports_root,
                programme_code=programme_code,
                academic_year=academic_year,
                annee_etude=annee_etude,
            )
    except RuntimeError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Failed to generate matieres export: %s", exc)
        raise HTTPException(status_code=500, detail="Failed to generate matieres export") from exc

    file_name = str(export_meta.get("file_name") or "")
    download_url = f"/tmp/exports/{file_name}" if file_name else None
    return {
        "status": "ok",
        "export_type": "matieres",
        "download_url": download_url,
        **export_meta,
    }


@app.post("/exports/etudiants")
async def export_etudiants_file(payload: dict = Body(default_factory=dict)) -> dict:
    exports_root = PROJECT_ROOT / "tmp" / "exports"
    programme_code = str(payload.get("programme_code") or "").strip() or None
    academic_year = str(payload.get("academic_year") or "").strip() or None
    annee_etude = str(payload.get("annee_etude") or "").strip() or None
    try:
        with get_session() as db:
            export_meta = export_etudiants_excel(
                db,
                output_dir=exports_root,
                programme_code=programme_code,
                academic_year=academic_year,
                annee_etude=annee_etude,
            )
    except RuntimeError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Failed to generate etudiants export: %s", exc)
        raise HTTPException(status_code=500, detail="Failed to generate etudiants export") from exc

    file_name = str(export_meta.get("file_name") or "")
    download_url = f"/tmp/exports/{file_name}" if file_name else None
    return {
        "status": "ok",
        "export_type": "etudiants",
        "download_url": download_url,
        **export_meta,
    }


@app.post("/exports/decision-moyenne-annuel")
async def export_decision_moyenne_annuel_file(payload: dict = Body(default_factory=dict)) -> dict:
    exports_root = PROJECT_ROOT / "tmp" / "exports"
    programme_code = str(payload.get("programme_code") or "").strip() or None
    academic_year = str(payload.get("academic_year") or "").strip() or None
    annee_etude = str(payload.get("annee_etude") or "").strip() or None
    try:
        with get_session() as db:
            export_meta = export_decision_moyenne_annuelle_excel(
                db,
                output_dir=exports_root,
                programme_code=programme_code,
                academic_year=academic_year,
                annee_etude=annee_etude,
            )
    except RuntimeError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Failed to generate decision moyenne annuel export: %s", exc)
        raise HTTPException(
            status_code=500,
            detail="Failed to generate decision moyenne annuel export",
        ) from exc

    file_name = str(export_meta.get("file_name") or "")
    download_url = f"/tmp/exports/{file_name}" if file_name else None
    return {
        "status": "ok",
        "export_type": "decision_moyenne_annuel",
        "download_url": download_url,
        **export_meta,
    }


@app.post("/exports/notes-s1")
async def export_notes_s1_file(payload: dict = Body(default_factory=dict)) -> dict:
    exports_root = PROJECT_ROOT / "tmp" / "exports"
    programme_code = str(payload.get("programme_code") or "").strip() or None
    academic_year = str(payload.get("academic_year") or "").strip() or None
    annee_etude = str(payload.get("annee_etude") or "").strip() or None

    try:
        with get_session() as db:
            export_meta = export_notes_s1_excel(
                db,
                output_dir=exports_root,
                programme_code=programme_code,
                academic_year=academic_year,
                annee_etude=annee_etude,
            )
    except RuntimeError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Failed to generate Notes S1 export: %s", exc)
        raise HTTPException(status_code=500, detail="Failed to generate Notes S1 export") from exc

    file_name = str(export_meta.get("file_name") or "")
    download_url = f"/tmp/exports/{file_name}" if file_name else None
    return {
        "status": "ok",
        "export_type": "notes_s1",
        "download_url": download_url,
        **export_meta,
    }


@app.post("/exports/notes-s2")
async def export_notes_s2_file(payload: dict = Body(default_factory=dict)) -> dict:
    exports_root = PROJECT_ROOT / "tmp" / "exports"
    programme_code = str(payload.get("programme_code") or "").strip() or None
    academic_year = str(payload.get("academic_year") or "").strip() or None
    annee_etude = str(payload.get("annee_etude") or "").strip() or None

    try:
        with get_session() as db:
            export_meta = export_notes_s2_excel(
                db,
                output_dir=exports_root,
                programme_code=programme_code,
                academic_year=academic_year,
                annee_etude=annee_etude,
            )
    except RuntimeError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Failed to generate Notes S2 export: %s", exc)
        raise HTTPException(status_code=500, detail="Failed to generate Notes S2 export") from exc

    file_name = str(export_meta.get("file_name") or "")
    download_url = f"/tmp/exports/{file_name}" if file_name else None
    return {
        "status": "ok",
        "export_type": "notes_s2",
        "download_url": download_url,
        **export_meta,
    }


@app.post("/exports/moyenne-semestrielle-s1")
async def export_moyenne_semestrielle_s1_file(payload: dict = Body(default_factory=dict)) -> dict:
    exports_root = PROJECT_ROOT / "tmp" / "exports"
    programme_code = str(payload.get("programme_code") or "").strip() or None
    academic_year = str(payload.get("academic_year") or "").strip() or None
    annee_etude = str(payload.get("annee_etude") or "").strip() or None
    try:
        with get_session() as db:
            export_meta = export_moyenne_semestrielle_s1_excel(
                db,
                output_dir=exports_root,
                programme_code=programme_code,
                academic_year=academic_year,
                annee_etude=annee_etude,
            )
    except RuntimeError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Failed to generate moyenne semestrielle S1 export: %s", exc)
        raise HTTPException(
            status_code=500,
            detail="Failed to generate moyenne semestrielle S1 export",
        ) from exc

    file_name = str(export_meta.get("file_name") or "")
    download_url = f"/tmp/exports/{file_name}" if file_name else None
    return {
        "status": "ok",
        "export_type": "moyenne_semestrielle_s1",
        "download_url": download_url,
        **export_meta,
    }


@app.post("/exports/moyenne-semestrielle-s2")
async def export_moyenne_semestrielle_s2_file(payload: dict = Body(default_factory=dict)) -> dict:
    exports_root = PROJECT_ROOT / "tmp" / "exports"
    programme_code = str(payload.get("programme_code") or "").strip() or None
    academic_year = str(payload.get("academic_year") or "").strip() or None
    annee_etude = str(payload.get("annee_etude") or "").strip() or None
    try:
        with get_session() as db:
            export_meta = export_moyenne_semestrielle_s2_excel(
                db,
                output_dir=exports_root,
                programme_code=programme_code,
                academic_year=academic_year,
                annee_etude=annee_etude,
            )
    except RuntimeError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Failed to generate moyenne semestrielle S2 export: %s", exc)
        raise HTTPException(
            status_code=500,
            detail="Failed to generate moyenne semestrielle S2 export",
        ) from exc

    file_name = str(export_meta.get("file_name") or "")
    download_url = f"/tmp/exports/{file_name}" if file_name else None
    return {
        "status": "ok",
        "export_type": "moyenne_semestrielle_s2",
        "download_url": download_url,
        **export_meta,
    }


if FRONTEND_ROOT is not None:
    tmp_root = PROJECT_ROOT / "tmp"
    if tmp_root.exists():
        app.mount("/tmp", StaticFiles(directory=str(tmp_root)), name="tmp-static")

    html_dir = FRONTEND_ROOT / "Html"
    js_dir = FRONTEND_ROOT / "Js"
    css_dir = FRONTEND_ROOT / "Css"

    if html_dir.exists():
        app.mount("/Html", StaticFiles(directory=str(html_dir)), name="frontend-html")
    if js_dir.exists():
        app.mount("/Js", StaticFiles(directory=str(js_dir)), name="frontend-js")
    if css_dir.exists():
        app.mount("/Css", StaticFiles(directory=str(css_dir)), name="frontend-css")
