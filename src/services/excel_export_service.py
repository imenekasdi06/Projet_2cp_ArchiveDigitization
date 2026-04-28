from __future__ import annotations

from datetime import datetime
from pathlib import Path
from typing import Any

from sqlalchemy.orm import Session, selectinload

from src.Database.models import (
    AnneeUniversitaire,
    Etudiant,
    Formation,
    Inscription,
    InscriptionPeriode,
    Matiere,
    Module,
    PeriodeProgramme,
    Programme,
    Resultat,
)


MATIERES_EXPORT_HEADERS = ["code", "titre", "coef", "programme", "diplôme(cycle)"]
DECISION_MOYENNE_ANNUEL_HEADERS = [
    "Matricule",
    "NomEtud",
    "Prenoms",
    "Rang",
    "Decision",
    "MoyAn",
    "RACMoyAn",
    "FORMATION",
    "ANNEE SCOLAIRE/PROGRAMME",
]
ETUDIANTS_EXPORT_HEADERS = [
    "Matricule",
    "NomEtud",
    "Prenoms",
    "Ddn",
    "LieuNaissance",
    "WilayaNaissance",
    "NomEtudA",
    "PrenomsA",
    "LieuNaissanceA",
    "Telephone",
    "AdressePrincipale",
    "WilayaResidence",
    "CommuneResidence",
    "AnneeBac",
    "MatriculeBac",
    "SerieBac",
    "MoyenneBac",
    "Pere",
    "PereA",
    "PrenomMere",
    "PrenomMereA",
    "NomMere",
    "NomMereA",
    "Interne",
    "ResidenceU",
    "Email",
    "Genre",
    "MatriculeProgres",
]
MOYENNE_SEMESTRIELLE_S1_HEADERS = [
    "Matricule",
    "Moy",
    "RACMoy",
    "FORMATION",
    "ANNEE SCOLAIRE/PROGRAMME",
]
MOYENNE_SEMESTRIELLE_S2_HEADERS = [
    "Matricule",
    "Moy",
    "RACMoy",
    "FORMATION",
    "ANNEE SCOLAIRE/PROGRAMME",
]


def _normalize_module_code(raw_code: str | None, fallback_index: int) -> str:
    base = "".join(ch for ch in str(raw_code or "").upper() if ch.isalnum())
    if not base:
        return f"M{fallback_index}"
    return base


def _matches_academic_year(annee_univ: AnneeUniversitaire | None, expected: str | None) -> bool:
    if not expected:
        return True
    value = str(expected).strip().lower()
    if not value:
        return True

    label = str(annee_univ.annee or "").strip().lower() if annee_univ else ""
    range_label = _format_annee_scolaire(annee_univ).strip().lower() if annee_univ else ""
    return value in {label, range_label}


def _matches_annee_etude(annee_univ: AnneeUniversitaire | None, expected: str | None) -> bool:
    if not expected:
        return True
    value = str(expected).strip().lower()
    if not value:
        return True
    label = str(annee_univ.annee or "").strip().lower() if annee_univ else ""
    return value in label


def _get_diploma_label(programme: Programme | None) -> str:
    if programme is None:
        return ""
    return "Doctorat" if bool(programme.doctorat) else "Ingenieur"


def _format_annee_scolaire(annee_univ: AnneeUniversitaire | None) -> str:
    if annee_univ is None:
        return ""
    if annee_univ.date_debut and annee_univ.date_fin:
        return f"{annee_univ.date_debut.year}-{annee_univ.date_fin.year}"
    return str(annee_univ.annee or "").strip()


def _format_formation(programme: Programme | None) -> str:
    if programme is None:
        return ""
    return str(programme.code or "").strip() or str(programme.titre or "").strip()


def _load_openpyxl() -> Any:
    try:
        from openpyxl import Workbook  # type: ignore
    except Exception as exc:  # pragma: no cover - import guard
        raise RuntimeError(
            "openpyxl is required for Excel exports. Install it with: pip install openpyxl"
        ) from exc
    return Workbook


def export_matieres_excel(
    db: Session,
    *,
    output_dir: str | Path,
    programme_code: str | None = None,
    academic_year: str | None = None,
    annee_etude: str | None = None,
) -> dict[str, Any]:
    Workbook = _load_openpyxl()
    expected_programme_code = str(programme_code).strip().lower() if programme_code else None
    use_result_scoping = bool(expected_programme_code or academic_year or annee_etude)

    allowed_module_ids: set[str] | None = None
    if use_result_scoping:
        scoped_inscriptions = (
            db.query(Inscription)
            .options(
                selectinload(Inscription.formation).selectinload(Formation.programme),
                selectinload(Inscription.formation).selectinload(Formation.annee_universitaire),
                selectinload(Inscription.periodes)
                .selectinload(InscriptionPeriode.resultats)
                .selectinload(Resultat.module),
            )
            .all()
        )

        allowed_module_ids = set()
        for inscription in scoped_inscriptions:
            formation: Formation | None = inscription.formation
            programme = formation.programme if formation else None
            annee_univ = formation.annee_universitaire if formation else None

            if expected_programme_code:
                code = str(programme.code or "").strip().lower() if programme else ""
                if code != expected_programme_code:
                    continue
            if not _matches_academic_year(annee_univ, academic_year):
                continue
            if not _matches_annee_etude(annee_univ, annee_etude):
                continue

            for periode in inscription.periodes or []:
                for resultat in periode.resultats or []:
                    if resultat.module_id is not None:
                        allowed_module_ids.add(str(resultat.module_id))

    rows: list[list[Any]] = []
    matieres = (
        db.query(Matiere)
        .options(
            selectinload(Matiere.modules)
            .selectinload(Module.periode)
            .selectinload(PeriodeProgramme.programme)
        )
        .order_by(Matiere.code.asc(), Matiere.title.asc(), Matiere.coefficient.asc())
        .all()
    )

    for matiere in matieres:
        programme_pairs: set[tuple[str, str]] = set()
        for module in matiere.modules or []:
            if allowed_module_ids is not None:
                module_id = str(module.id) if module.id is not None else None
                if module_id is None or module_id not in allowed_module_ids:
                    continue

            periode = module.periode
            programme = periode.programme if periode else None
            programme_item_code = str(programme.code).strip() if programme and programme.code else ""
            diploma_label = _get_diploma_label(programme)
            if programme_item_code or diploma_label:
                programme_pairs.add((programme_item_code, diploma_label))

        if expected_programme_code:
            programme_pairs = {
                pair
                for pair in programme_pairs
                if str(pair[0] or "").strip().lower() == expected_programme_code
            }

        if not programme_pairs:
            if expected_programme_code:
                continue
            rows.append([
                matiere.code,
                matiere.title,
                float(matiere.coefficient),
                "",
                "",
            ])
            continue

        for programme_item_code, diploma_label in sorted(programme_pairs):
            rows.append([
                matiere.code,
                matiere.title,
                float(matiere.coefficient),
                programme_item_code,
                diploma_label,
            ])

    output_root = Path(output_dir)
    output_root.mkdir(parents=True, exist_ok=True)

    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    file_name = f"matieres_export_{timestamp}.xlsx"
    output_path = output_root / file_name

    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "Feuil1"
    sheet.append(MATIERES_EXPORT_HEADERS)
    for row in rows:
        sheet.append(row)
    workbook.save(output_path)

    return {
        "file_name": file_name,
        "output_path": str(output_path),
        "rows_count": len(rows),
        "columns": MATIERES_EXPORT_HEADERS,
        "filters": {
            "programme_code": programme_code,
            "academic_year": academic_year,
            "annee_etude": annee_etude,
        },
    }


def export_decision_moyenne_annuelle_excel(
    db: Session,
    *,
    output_dir: str | Path,
    programme_code: str | None = None,
    academic_year: str | None = None,
    annee_etude: str | None = None,
) -> dict[str, Any]:
    Workbook = _load_openpyxl()

    inscriptions = (
        db.query(Inscription)
        .options(
            selectinload(Inscription.etudiant),
            selectinload(Inscription.formation)
            .selectinload(Formation.programme),
            selectinload(Inscription.formation)
            .selectinload(Formation.annee_universitaire),
        )
        .all()
    )

    rows: list[list[Any]] = []
    for inscription in inscriptions:
        etudiant: Etudiant | None = inscription.etudiant
        formation: Formation | None = inscription.formation
        programme = formation.programme if formation else None
        annee_univ = formation.annee_universitaire if formation else None

        if programme_code:
            code = str(programme.code or "").strip().lower() if programme else ""
            if code != str(programme_code).strip().lower():
                continue
        if not _matches_academic_year(annee_univ, academic_year):
            continue
        if not _matches_annee_etude(annee_univ, annee_etude):
            continue

        moy_an = float(inscription.moy) if inscription.moy is not None else None
        rac_moy_an = moy_an if bool(inscription.rattrapage) and moy_an is not None else None
        formation_label = _format_formation(programme)
        annee_scolaire = _format_annee_scolaire(annee_univ)
        annee_programme = (
            f"{annee_scolaire} / {formation_label}"
            if annee_scolaire and formation_label
            else (annee_scolaire or formation_label)
        )

        rows.append([
            str(etudiant.matricule or "") if etudiant else "",
            str(etudiant.nom or "") if etudiant else "",
            str(etudiant.prenom or "") if etudiant else "",
            int(inscription.rang) if inscription.rang is not None else None,
            str(inscription.decisionJury or "").strip() or None,
            moy_an,
            rac_moy_an,
            formation_label,
            annee_programme,
        ])

    rows.sort(key=lambda row: (str(row[8] or ""), str(row[1] or ""), str(row[2] or ""), str(row[0] or "")))

    output_root = Path(output_dir)
    output_root.mkdir(parents=True, exist_ok=True)

    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    file_name = f"decision_moyenne_annuelle_export_{timestamp}.xlsx"
    output_path = output_root / file_name

    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "Feuil1"
    sheet.append(DECISION_MOYENNE_ANNUEL_HEADERS)
    for row in rows:
        sheet.append(row)
    workbook.save(output_path)

    return {
        "file_name": file_name,
        "output_path": str(output_path),
        "rows_count": len(rows),
        "columns": DECISION_MOYENNE_ANNUEL_HEADERS,
        "filters": {
            "programme_code": programme_code,
            "academic_year": academic_year,
            "annee_etude": annee_etude,
        },
    }


def export_notes_s1_excel(
    db: Session,
    *,
    output_dir: str | Path,
    programme_code: str | None = None,
    academic_year: str | None = None,
    annee_etude: str | None = None,
) -> dict[str, Any]:
    Workbook = _load_openpyxl()

    inscriptions = (
        db.query(Inscription)
        .options(
            selectinload(Inscription.etudiant),
            selectinload(Inscription.formation)
            .selectinload(Formation.programme),
            selectinload(Inscription.formation)
            .selectinload(Formation.annee_universitaire),
            selectinload(Inscription.periodes)
            .selectinload(InscriptionPeriode.periode_programme),
            selectinload(Inscription.periodes)
            .selectinload(InscriptionPeriode.resultats)
            .selectinload(Resultat.module)
            .selectinload(Module.matiere),
        )
        .all()
    )

    filtered: list[Inscription] = []
    for inscription in inscriptions:
        formation: Formation | None = inscription.formation
        programme = formation.programme if formation else None
        annee_univ = formation.annee_universitaire if formation else None

        if programme_code:
            code = str(programme.code or "").strip().lower() if programme else ""
            if code != str(programme_code).strip().lower():
                continue

        if not _matches_academic_year(annee_univ, academic_year):
            continue
        if not _matches_annee_etude(annee_univ, annee_etude):
            continue

        has_s1_period = any(
            (periode.periode_programme is not None)
            and str(periode.periode_programme.libelle or "").strip().upper() == "S1"
            for periode in inscription.periodes or []
        )
        if has_s1_period:
            filtered.append(inscription)

    module_codes: list[str] = []
    seen_codes: set[str] = set()
    for inscription in filtered:
        for periode in inscription.periodes or []:
            periode_programme = periode.periode_programme
            if not periode_programme or str(periode_programme.libelle or "").strip().upper() != "S1":
                continue
            for resultat in periode.resultats or []:
                matiere = resultat.module.matiere if resultat.module else None
                norm_code = _normalize_module_code(matiere.code if matiere else None, fallback_index=len(seen_codes) + 1)
                if norm_code not in seen_codes:
                    seen_codes.add(norm_code)
                    module_codes.append(norm_code)

    module_codes.sort()
    headers = ["Matricule"]
    for code in module_codes:
        headers.append(f"Moy{code}")
        headers.append(f"RACMoy{code}")

    rows: list[list[Any]] = []
    for inscription in filtered:
        etudiant: Etudiant | None = inscription.etudiant
        s1_scores: dict[str, float | None] = {}

        for periode in inscription.periodes or []:
            periode_programme = periode.periode_programme
            if not periode_programme or str(periode_programme.libelle or "").strip().upper() != "S1":
                continue
            for resultat in periode.resultats or []:
                matiere = resultat.module.matiere if resultat.module else None
                norm_code = _normalize_module_code(matiere.code if matiere else None, fallback_index=1)
                s1_scores[norm_code] = float(resultat.moy) if resultat.moy is not None else None

        row: list[Any] = [str(etudiant.matricule or "") if etudiant else ""]
        for code in module_codes:
            score = s1_scores.get(code)
            row.append(score)
            row.append(score if bool(inscription.rattrapage) and score is not None else None)
        rows.append(row)

    rows.sort(key=lambda row: str(row[0] or ""))

    output_root = Path(output_dir)
    output_root.mkdir(parents=True, exist_ok=True)

    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    file_name = f"notes_s1_export_{timestamp}.xlsx"
    output_path = output_root / file_name

    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "Feuil1"
    sheet.append(headers)
    for row in rows:
        sheet.append(row)
    workbook.save(output_path)

    return {
        "file_name": file_name,
        "output_path": str(output_path),
        "rows_count": len(rows),
        "columns": headers,
        "filters": {
            "programme_code": programme_code,
            "academic_year": academic_year,
            "annee_etude": annee_etude,
        },
        "modules_count": len(module_codes),
        "modules": module_codes,
    }


def export_notes_s2_excel(
    db: Session,
    *,
    output_dir: str | Path,
    programme_code: str | None = None,
    academic_year: str | None = None,
    annee_etude: str | None = None,
) -> dict[str, Any]:
    Workbook = _load_openpyxl()

    inscriptions = (
        db.query(Inscription)
        .options(
            selectinload(Inscription.etudiant),
            selectinload(Inscription.formation)
            .selectinload(Formation.programme),
            selectinload(Inscription.formation)
            .selectinload(Formation.annee_universitaire),
            selectinload(Inscription.periodes)
            .selectinload(InscriptionPeriode.periode_programme),
            selectinload(Inscription.periodes)
            .selectinload(InscriptionPeriode.resultats)
            .selectinload(Resultat.module)
            .selectinload(Module.matiere),
        )
        .all()
    )

    filtered: list[Inscription] = []
    for inscription in inscriptions:
        formation: Formation | None = inscription.formation
        programme = formation.programme if formation else None
        annee_univ = formation.annee_universitaire if formation else None

        if programme_code:
            code = str(programme.code or "").strip().lower() if programme else ""
            if code != str(programme_code).strip().lower():
                continue

        if not _matches_academic_year(annee_univ, academic_year):
            continue
        if not _matches_annee_etude(annee_univ, annee_etude):
            continue

        has_s2_period = any(
            (periode.periode_programme is not None)
            and str(periode.periode_programme.libelle or "").strip().upper() == "S2"
            for periode in inscription.periodes or []
        )
        if has_s2_period:
            filtered.append(inscription)

    module_codes: list[str] = []
    seen_codes: set[str] = set()
    for inscription in filtered:
        for periode in inscription.periodes or []:
            periode_programme = periode.periode_programme
            if not periode_programme or str(periode_programme.libelle or "").strip().upper() != "S2":
                continue
            for resultat in periode.resultats or []:
                matiere = resultat.module.matiere if resultat.module else None
                norm_code = _normalize_module_code(matiere.code if matiere else None, fallback_index=len(seen_codes) + 1)
                if norm_code not in seen_codes:
                    seen_codes.add(norm_code)
                    module_codes.append(norm_code)

    module_codes.sort()
    headers = ["Matricule"]
    for code in module_codes:
        headers.append(f"Moy{code}")
        headers.append(f"RACMoy{code}")

    rows: list[list[Any]] = []
    for inscription in filtered:
        etudiant: Etudiant | None = inscription.etudiant
        s2_scores: dict[str, float | None] = {}

        for periode in inscription.periodes or []:
            periode_programme = periode.periode_programme
            if not periode_programme or str(periode_programme.libelle or "").strip().upper() != "S2":
                continue
            for resultat in periode.resultats or []:
                matiere = resultat.module.matiere if resultat.module else None
                norm_code = _normalize_module_code(matiere.code if matiere else None, fallback_index=1)
                s2_scores[norm_code] = float(resultat.moy) if resultat.moy is not None else None

        row: list[Any] = [str(etudiant.matricule or "") if etudiant else ""]
        for code in module_codes:
            score = s2_scores.get(code)
            row.append(score)
            row.append(score if bool(inscription.rattrapage) and score is not None else None)
        rows.append(row)

    rows.sort(key=lambda row: str(row[0] or ""))

    output_root = Path(output_dir)
    output_root.mkdir(parents=True, exist_ok=True)

    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    file_name = f"notes_s2_export_{timestamp}.xlsx"
    output_path = output_root / file_name

    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "Feuil1"
    sheet.append(headers)
    for row in rows:
        sheet.append(row)
    workbook.save(output_path)

    return {
        "file_name": file_name,
        "output_path": str(output_path),
        "rows_count": len(rows),
        "columns": headers,
        "filters": {
            "programme_code": programme_code,
            "academic_year": academic_year,
            "annee_etude": annee_etude,
        },
        "modules_count": len(module_codes),
        "modules": module_codes,
    }


def export_etudiants_excel(
    db: Session,
    *,
    output_dir: str | Path,
    programme_code: str | None = None,
    academic_year: str | None = None,
    annee_etude: str | None = None,
) -> dict[str, Any]:
    Workbook = _load_openpyxl()

    has_filters = bool(programme_code or academic_year or annee_etude)
    if has_filters:
        inscriptions = (
            db.query(Inscription)
            .options(
                selectinload(Inscription.etudiant),
                selectinload(Inscription.formation).selectinload(Formation.programme),
                selectinload(Inscription.formation).selectinload(Formation.annee_universitaire),
            )
            .all()
        )

        etudiant_by_id: dict[str, Etudiant] = {}
        for inscription in inscriptions:
            etudiant: Etudiant | None = inscription.etudiant
            formation: Formation | None = inscription.formation
            programme = formation.programme if formation else None
            annee_univ = formation.annee_universitaire if formation else None

            if programme_code:
                code = str(programme.code or "").strip().lower() if programme else ""
                if code != str(programme_code).strip().lower():
                    continue
            if not _matches_academic_year(annee_univ, academic_year):
                continue
            if not _matches_annee_etude(annee_univ, annee_etude):
                continue

            if etudiant is not None and etudiant.id is not None:
                etudiant_by_id[str(etudiant.id)] = etudiant

        etudiants = sorted(
            etudiant_by_id.values(),
            key=lambda item: (str(item.nom or ""), str(item.prenom or ""), str(item.id or "")),
        )
    else:
        etudiants = db.query(Etudiant).order_by(Etudiant.nom.asc(), Etudiant.prenom.asc(), Etudiant.id.asc()).all()

    rows: list[list[Any]] = []
    for etudiant in etudiants:
        ddn = etudiant.date_naissance.isoformat() if etudiant.date_naissance else None
        nom = str(etudiant.nom or "").strip()
        prenom = str(etudiant.prenom or "").strip()
        lieu = str(etudiant.lieu_naissance or "").strip() or None

        rows.append([
            str(etudiant.matricule or "").strip(),
            nom or None,
            prenom or None,
            ddn,
            lieu,
            None,
            nom.upper() if nom else None,
            prenom.upper() if prenom else None,
            lieu.upper() if lieu else None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            str(etudiant.sexe or "").strip() or None,
            str(etudiant.matricule or "").strip() or None,
        ])

    output_root = Path(output_dir)
    output_root.mkdir(parents=True, exist_ok=True)

    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    file_name = f"etudiants_export_{timestamp}.xlsx"
    output_path = output_root / file_name

    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "Feuil1"
    sheet.append(ETUDIANTS_EXPORT_HEADERS)
    for row in rows:
        sheet.append(row)
    workbook.save(output_path)

    return {
        "file_name": file_name,
        "output_path": str(output_path),
        "rows_count": len(rows),
        "columns": ETUDIANTS_EXPORT_HEADERS,
        "filters": {
            "programme_code": programme_code,
            "academic_year": academic_year,
            "annee_etude": annee_etude,
        },
    }


def export_moyenne_semestrielle_s1_excel(
    db: Session,
    *,
    output_dir: str | Path,
    programme_code: str | None = None,
    academic_year: str | None = None,
    annee_etude: str | None = None,
) -> dict[str, Any]:
    Workbook = _load_openpyxl()

    inscriptions = (
        db.query(Inscription)
        .options(
            selectinload(Inscription.etudiant),
            selectinload(Inscription.formation).selectinload(Formation.programme),
            selectinload(Inscription.formation).selectinload(Formation.annee_universitaire),
            selectinload(Inscription.periodes).selectinload(InscriptionPeriode.periode_programme),
        )
        .all()
    )

    rows: list[list[Any]] = []
    for inscription in inscriptions:
        etudiant: Etudiant | None = inscription.etudiant
        formation: Formation | None = inscription.formation
        programme = formation.programme if formation else None
        annee_univ = formation.annee_universitaire if formation else None

        if programme_code:
            code = str(programme.code or "").strip().lower() if programme else ""
            if code != str(programme_code).strip().lower():
                continue
        if not _matches_academic_year(annee_univ, academic_year):
            continue
        if not _matches_annee_etude(annee_univ, annee_etude):
            continue

        s1_periods = [
            periode
            for periode in (inscription.periodes or [])
            if periode.periode_programme
            and str(periode.periode_programme.libelle or "").strip().upper() == "S1"
        ]
        if not s1_periods:
            continue

        s1_periods.sort(key=lambda item: str(item.id or ""))
        selected_s1 = next((p for p in s1_periods if p.moy is not None), s1_periods[-1])

        moy = float(selected_s1.moy) if selected_s1.moy is not None else None
        rac_moy = moy if bool(inscription.rattrapage) and moy is not None else None
        formation_label = _format_formation(programme)
        annee_scolaire = _format_annee_scolaire(annee_univ)
        annee_programme = (
            f"{annee_scolaire} / {formation_label}"
            if annee_scolaire and formation_label
            else (annee_scolaire or formation_label)
        )

        rows.append([
            str(etudiant.matricule or "") if etudiant else "",
            moy,
            rac_moy,
            formation_label,
            annee_programme,
        ])

    rows.sort(key=lambda row: (str(row[4] or ""), str(row[0] or "")))

    output_root = Path(output_dir)
    output_root.mkdir(parents=True, exist_ok=True)

    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    file_name = f"moyenne_semestrielle_s1_export_{timestamp}.xlsx"
    output_path = output_root / file_name

    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "Feuil1"
    sheet.append(MOYENNE_SEMESTRIELLE_S1_HEADERS)
    for row in rows:
        sheet.append(row)
    workbook.save(output_path)

    return {
        "file_name": file_name,
        "output_path": str(output_path),
        "rows_count": len(rows),
        "columns": MOYENNE_SEMESTRIELLE_S1_HEADERS,
        "filters": {
            "programme_code": programme_code,
            "academic_year": academic_year,
            "annee_etude": annee_etude,
        },
    }


def export_moyenne_semestrielle_s2_excel(
    db: Session,
    *,
    output_dir: str | Path,
    programme_code: str | None = None,
    academic_year: str | None = None,
    annee_etude: str | None = None,
) -> dict[str, Any]:
    Workbook = _load_openpyxl()

    inscriptions = (
        db.query(Inscription)
        .options(
            selectinload(Inscription.etudiant),
            selectinload(Inscription.formation).selectinload(Formation.programme),
            selectinload(Inscription.formation).selectinload(Formation.annee_universitaire),
            selectinload(Inscription.periodes).selectinload(InscriptionPeriode.periode_programme),
        )
        .all()
    )

    rows: list[list[Any]] = []
    for inscription in inscriptions:
        etudiant: Etudiant | None = inscription.etudiant
        formation: Formation | None = inscription.formation
        programme = formation.programme if formation else None
        annee_univ = formation.annee_universitaire if formation else None

        if programme_code:
            code = str(programme.code or "").strip().lower() if programme else ""
            if code != str(programme_code).strip().lower():
                continue
        if not _matches_academic_year(annee_univ, academic_year):
            continue
        if not _matches_annee_etude(annee_univ, annee_etude):
            continue

        s2_periods = [
            periode
            for periode in (inscription.periodes or [])
            if periode.periode_programme
            and str(periode.periode_programme.libelle or "").strip().upper() == "S2"
        ]
        if not s2_periods:
            continue

        s2_periods.sort(key=lambda item: str(item.id or ""))
        selected_s2 = next((p for p in s2_periods if p.moy is not None), s2_periods[-1])

        moy = float(selected_s2.moy) if selected_s2.moy is not None else None
        rac_moy = moy if bool(inscription.rattrapage) and moy is not None else None
        formation_label = _format_formation(programme)
        annee_scolaire = _format_annee_scolaire(annee_univ)
        annee_programme = (
            f"{annee_scolaire} / {formation_label}"
            if annee_scolaire and formation_label
            else (annee_scolaire or formation_label)
        )

        rows.append([
            str(etudiant.matricule or "") if etudiant else "",
            moy,
            rac_moy,
            formation_label,
            annee_programme,
        ])

    rows.sort(key=lambda row: (str(row[4] or ""), str(row[0] or "")))

    output_root = Path(output_dir)
    output_root.mkdir(parents=True, exist_ok=True)

    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    file_name = f"moyenne_semestrielle_s2_export_{timestamp}.xlsx"
    output_path = output_root / file_name

    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "Feuil1"
    sheet.append(MOYENNE_SEMESTRIELLE_S2_HEADERS)
    for row in rows:
        sheet.append(row)
    workbook.save(output_path)

    return {
        "file_name": file_name,
        "output_path": str(output_path),
        "rows_count": len(rows),
        "columns": MOYENNE_SEMESTRIELLE_S2_HEADERS,
        "filters": {
            "programme_code": programme_code,
            "academic_year": academic_year,
            "annee_etude": annee_etude,
        },
    }
