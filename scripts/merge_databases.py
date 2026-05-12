import argparse
import os
import re
from datetime import datetime
from typing import Iterable
from uuid import UUID, uuid4

from sqlalchemy.orm import Session, sessionmaker

from src.Database.models import (
    AnneeUniversitaire,
    Etudiant,
    Formation,
    Groupe,
    Inscription,
    InscriptionPeriode,
    MatriculeConflictCase,
    Matiere,
    Module,
    PendingMatriculeCase,
    PeriodeProgramme,
    Programme,
    RechercheNameLog,
    Resultat,
    VariationNom,
)
from src.services.database import create_database_engine
from src.services.fuzzy_name_service import apply_student_search_keys
from src.services.matricule_service import (
    _generate_unique_matricule,
    append_matricule_conflict_case,
    append_pending_matricule_case,
)


def _normalize_text(value: str | None) -> str:
    if not value:
        return ""
    return re.sub(r"\s+", " ", value).strip().lower()


def _same_identity(left: Etudiant, right: Etudiant) -> bool:
    return _normalize_text(left.nom) == _normalize_text(right.nom) and _normalize_text(left.prenom) == _normalize_text(right.prenom)


def _ensure_unique_id(session: Session, model, candidate_id: UUID | None) -> UUID:
    if candidate_id is None:
        return uuid4()
    if session.query(model.id).filter(model.id == candidate_id).first() is None:
        return candidate_id
    return uuid4()


def _set_if_value(target, field: str, value):
    if value is not None:
        setattr(target, field, value)


def _merge_student_fields(target: Etudiant, source: Etudiant) -> None:
    if not target.sexe and source.sexe:
        target.sexe = source.sexe
    if not target.date_naissance and source.date_naissance:
        target.date_naissance = source.date_naissance
    if not target.lieu_naissance and source.lieu_naissance:
        target.lieu_naissance = source.lieu_naissance
    apply_student_search_keys(target)


def _merge_programmes(src: Session, tgt: Session, mapping: dict[UUID, UUID]) -> None:
    for row in src.query(Programme).order_by(Programme.id.asc()).all():
        existing = tgt.query(Programme).filter(Programme.code == row.code).first()
        if existing is not None:
            mapping[row.id] = existing.id
            continue

        new_id = _ensure_unique_id(tgt, Programme, row.id)
        created = Programme(
            id=new_id,
            code=row.code,
            titre=row.titre,
            doctorat=row.doctorat,
        )
        _set_if_value(created, "created_at", row.created_at)
        _set_if_value(created, "updated_at", row.updated_at)
        tgt.add(created)
        tgt.flush()
        mapping[row.id] = created.id


def _merge_annees(src: Session, tgt: Session, mapping: dict[UUID, UUID]) -> None:
    for row in src.query(AnneeUniversitaire).order_by(AnneeUniversitaire.id.asc()).all():
        existing = (
            tgt.query(AnneeUniversitaire)
            .filter(
                AnneeUniversitaire.annee == row.annee,
                AnneeUniversitaire.date_debut == row.date_debut,
                AnneeUniversitaire.date_fin == row.date_fin,
            )
            .first()
        )
        if existing is not None:
            mapping[row.id] = existing.id
            continue

        new_id = _ensure_unique_id(tgt, AnneeUniversitaire, row.id)
        created = AnneeUniversitaire(
            id=new_id,
            annee=row.annee,
            date_debut=row.date_debut,
            date_fin=row.date_fin,
        )
        _set_if_value(created, "created_at", row.created_at)
        _set_if_value(created, "updated_at", row.updated_at)
        tgt.add(created)
        tgt.flush()
        mapping[row.id] = created.id


def _merge_formations(
    src: Session,
    tgt: Session,
    mapping: dict[UUID, UUID],
    programme_map: dict[UUID, UUID],
    annee_map: dict[UUID, UUID],
) -> None:
    for row in src.query(Formation).order_by(Formation.id.asc()).all():
        programme_id = programme_map.get(row.programme_id)
        annee_id = annee_map.get(row.annee_univ_id)
        if programme_id is None or annee_id is None:
            continue

        existing = (
            tgt.query(Formation)
            .filter(Formation.programme_id == programme_id, Formation.annee_univ_id == annee_id)
            .first()
        )
        if existing is not None:
            mapping[row.id] = existing.id
            continue

        new_id = _ensure_unique_id(tgt, Formation, row.id)
        created = Formation(
            id=new_id,
            programme_id=programme_id,
            annee_univ_id=annee_id,
        )
        _set_if_value(created, "created_at", row.created_at)
        _set_if_value(created, "updated_at", row.updated_at)
        tgt.add(created)
        tgt.flush()
        mapping[row.id] = created.id


def _merge_groupes(src: Session, tgt: Session, mapping: dict[UUID, UUID], formation_map: dict[UUID, UUID]) -> None:
    for row in src.query(Groupe).order_by(Groupe.id.asc()).all():
        formation_id = formation_map.get(row.formation_id)
        if formation_id is None:
            continue

        existing = tgt.query(Groupe).filter(Groupe.formation_id == formation_id, Groupe.code == row.code).first()
        if existing is not None:
            mapping[row.id] = existing.id
            continue

        new_id = _ensure_unique_id(tgt, Groupe, row.id)
        created = Groupe(
            id=new_id,
            code=row.code,
            formation_id=formation_id,
        )
        _set_if_value(created, "created_at", row.created_at)
        _set_if_value(created, "updated_at", row.updated_at)
        tgt.add(created)
        tgt.flush()
        mapping[row.id] = created.id


def _merge_periodes(
    src: Session,
    tgt: Session,
    mapping: dict[UUID, UUID],
    programme_map: dict[UUID, UUID],
) -> None:
    for row in src.query(PeriodeProgramme).order_by(PeriodeProgramme.id.asc()).all():
        programme_id = programme_map.get(row.programme_id)
        if programme_id is None:
            continue

        existing = (
            tgt.query(PeriodeProgramme)
            .filter(PeriodeProgramme.programme_id == programme_id, PeriodeProgramme.libelle == row.libelle)
            .first()
        )
        if existing is not None:
            mapping[row.id] = existing.id
            continue

        new_id = _ensure_unique_id(tgt, PeriodeProgramme, row.id)
        created = PeriodeProgramme(
            id=new_id,
            libelle=row.libelle,
            ordre=row.ordre,
            programme_id=programme_id,
        )
        _set_if_value(created, "created_at", row.created_at)
        _set_if_value(created, "updated_at", row.updated_at)
        tgt.add(created)
        tgt.flush()
        mapping[row.id] = created.id


def _merge_matieres(src: Session, tgt: Session, mapping: dict[UUID, UUID]) -> None:
    for row in src.query(Matiere).order_by(Matiere.id.asc()).all():
        existing = (
            tgt.query(Matiere)
            .filter(
                Matiere.code == row.code,
                Matiere.title == row.title,
                Matiere.coefficient == row.coefficient,
            )
            .first()
        )
        if existing is not None:
            mapping[row.id] = existing.id
            continue

        new_id = _ensure_unique_id(tgt, Matiere, row.id)
        created = Matiere(
            id=new_id,
            code=row.code,
            title=row.title,
            coefficient=row.coefficient,
        )
        _set_if_value(created, "created_at", row.created_at)
        _set_if_value(created, "updated_at", row.updated_at)
        tgt.add(created)
        tgt.flush()
        mapping[row.id] = created.id


def _merge_modules(
    src: Session,
    tgt: Session,
    mapping: dict[UUID, UUID],
    matiere_map: dict[UUID, UUID],
    periode_map: dict[UUID, UUID],
) -> None:
    for row in src.query(Module).order_by(Module.id.asc()).all():
        matiere_id = matiere_map.get(row.matiere_id)
        periode_id = periode_map.get(row.periode_id)
        if matiere_id is None or periode_id is None:
            continue

        existing = (
            tgt.query(Module)
            .filter(Module.matiere_id == matiere_id, Module.periode_id == periode_id)
            .first()
        )
        if existing is not None:
            mapping[row.id] = existing.id
            continue

        new_id = _ensure_unique_id(tgt, Module, row.id)
        created = Module(
            id=new_id,
            matiere_id=matiere_id,
            periode_id=periode_id,
            coefficient=row.coefficient,
        )
        _set_if_value(created, "created_at", row.created_at)
        _set_if_value(created, "updated_at", row.updated_at)
        tgt.add(created)
        tgt.flush()
        mapping[row.id] = created.id


def _merge_students(
    src: Session,
    tgt: Session,
    mapping: dict[UUID, UUID],
    source_label: str,
) -> None:
    for row in src.query(Etudiant).order_by(Etudiant.id.asc()).all():
        if not row.matricule:
            continue

        existing = tgt.query(Etudiant).filter(Etudiant.matricule == row.matricule).first()
        if existing is not None and _same_identity(row, existing):
            mapping[row.id] = existing.id
            _merge_student_fields(existing, row)
            continue

        if existing is not None:
            new_id = _ensure_unique_id(tgt, Etudiant, row.id)
            temp_matricule = _generate_unique_matricule(
                tgt,
                nom=row.nom,
                prenom=row.prenom,
                annee_univ=None,
                temporary=True,
            )
            created = Etudiant(
                id=new_id,
                nom=row.nom,
                prenom=row.prenom,
                matricule=temp_matricule,
                sexe=row.sexe,
                date_naissance=row.date_naissance,
                lieu_naissance=row.lieu_naissance,
            )
            apply_student_search_keys(created)
            tgt.add(created)
            tgt.flush()
            mapping[row.id] = created.id

            append_pending_matricule_case(
                tgt,
                nom=row.nom,
                prenom=row.prenom,
                generated_matricule=temp_matricule,
                annee_univ=None,
                student_id=created.id,
                source={
                    "source_db": source_label,
                    "source_student_id": str(row.id),
                    "provided_matricule": row.matricule,
                },
            )

            append_matricule_conflict_case(
                tgt,
                candidate_student=created,
                owner_student=existing,
                provided_matricule=row.matricule,
                reason="provided_matricule_already_assigned",
                context={
                    "source_db": source_label,
                    "source_student_id": str(row.id),
                },
            )
            continue

        new_id = _ensure_unique_id(tgt, Etudiant, row.id)
        created = Etudiant(
            id=new_id,
            nom=row.nom,
            prenom=row.prenom,
            matricule=row.matricule,
            sexe=row.sexe,
            date_naissance=row.date_naissance,
            lieu_naissance=row.lieu_naissance,
        )
        apply_student_search_keys(created)
        _set_if_value(created, "created_at", row.created_at)
        _set_if_value(created, "updated_at", row.updated_at)
        tgt.add(created)
        tgt.flush()
        mapping[row.id] = created.id


def _merge_inscriptions(
    src: Session,
    tgt: Session,
    mapping: dict[UUID, UUID],
    student_map: dict[UUID, UUID],
    formation_map: dict[UUID, UUID],
    groupe_map: dict[UUID, UUID],
) -> None:
    for row in src.query(Inscription).order_by(Inscription.id.asc()).all():
        student_id = student_map.get(row.etudiant_id)
        formation_id = formation_map.get(row.formation_id)
        groupe_id = groupe_map.get(row.groupe_id)
        if student_id is None or formation_id is None or groupe_id is None:
            continue

        existing = (
            tgt.query(Inscription)
            .filter(Inscription.etudiant_id == student_id, Inscription.formation_id == formation_id)
            .first()
        )
        if existing is not None:
            mapping[row.id] = existing.id
            if existing.groupe_id is None:
                existing.groupe_id = groupe_id
            if existing.moy is None:
                existing.moy = row.moy
            if existing.rang is None:
                existing.rang = row.rang
            if existing.niveau is None:
                existing.niveau = row.niveau
            if existing.academic_year_start is None:
                existing.academic_year_start = row.academic_year_start
            if existing.academic_year_end is None:
                existing.academic_year_end = row.academic_year_end
            if not existing.decisionJury and row.decisionJury:
                existing.decisionJury = row.decisionJury
            if not existing.observation and row.observation:
                existing.observation = row.observation
            if existing.note_de_stage is None:
                existing.note_de_stage = row.note_de_stage
            continue

        new_id = _ensure_unique_id(tgt, Inscription, row.id)
        created = Inscription(
            id=new_id,
            etudiant_id=student_id,
            formation_id=formation_id,
            groupe_id=groupe_id,
            moy=row.moy,
            rachat=row.rachat,
            rattrapage=row.rattrapage,
            rang=row.rang,
            niveau=row.niveau,
            academic_year_start=row.academic_year_start,
            academic_year_end=row.academic_year_end,
            decisionJury=row.decisionJury,
            observation=row.observation,
            note_de_stage=row.note_de_stage,
            date_inscription=row.date_inscription,
        )
        _set_if_value(created, "created_at", row.created_at)
        _set_if_value(created, "updated_at", row.updated_at)
        tgt.add(created)
        tgt.flush()
        mapping[row.id] = created.id


def _merge_inscription_periodes(
    src: Session,
    tgt: Session,
    mapping: dict[UUID, UUID],
    inscription_map: dict[UUID, UUID],
    periode_map: dict[UUID, UUID],
    groupe_map: dict[UUID, UUID],
) -> None:
    for row in src.query(InscriptionPeriode).order_by(InscriptionPeriode.id.asc()).all():
        inscription_id = inscription_map.get(row.inscription_id)
        periode_id = periode_map.get(row.periodepgm_id)
        groupe_id = groupe_map.get(row.groupe_id)
        if inscription_id is None or periode_id is None or groupe_id is None:
            continue

        existing = (
            tgt.query(InscriptionPeriode)
            .filter(
                InscriptionPeriode.inscription_id == inscription_id,
                InscriptionPeriode.periodepgm_id == periode_id,
            )
            .first()
        )
        if existing is not None:
            mapping[row.id] = existing.id
            if existing.groupe_id is None:
                existing.groupe_id = groupe_id
            if existing.moy is None:
                existing.moy = row.moy
            continue

        new_id = _ensure_unique_id(tgt, InscriptionPeriode, row.id)
        created = InscriptionPeriode(
            id=new_id,
            inscription_id=inscription_id,
            periodepgm_id=periode_id,
            groupe_id=groupe_id,
            moy=row.moy,
        )
        _set_if_value(created, "created_at", row.created_at)
        _set_if_value(created, "updated_at", row.updated_at)
        tgt.add(created)
        tgt.flush()
        mapping[row.id] = created.id


def _merge_resultats(
    src: Session,
    tgt: Session,
    mapping: dict[UUID, UUID],
    inscription_periode_map: dict[UUID, UUID],
    module_map: dict[UUID, UUID],
) -> None:
    for row in src.query(Resultat).order_by(Resultat.id.asc()).all():
        inscription_per_id = inscription_periode_map.get(row.inscriptionPer_id)
        module_id = module_map.get(row.module_id)
        if inscription_per_id is None or module_id is None:
            continue

        existing = (
            tgt.query(Resultat)
            .filter(Resultat.inscriptionPer_id == inscription_per_id, Resultat.module_id == module_id)
            .first()
        )
        if existing is not None:
            mapping[row.id] = existing.id
            if existing.moy is None:
                existing.moy = row.moy
            if existing.note_cc is None:
                existing.note_cc = row.note_cc
            if existing.note_exam is None:
                existing.note_exam = row.note_exam
            continue

        new_id = _ensure_unique_id(tgt, Resultat, row.id)
        created = Resultat(
            id=new_id,
            inscriptionPer_id=inscription_per_id,
            module_id=module_id,
            moy=row.moy,
            note_cc=row.note_cc,
            note_exam=row.note_exam,
        )
        _set_if_value(created, "created_at", row.created_at)
        _set_if_value(created, "updated_at", row.updated_at)
        tgt.add(created)
        tgt.flush()
        mapping[row.id] = created.id


def _merge_variations(
    src: Session,
    tgt: Session,
    student_map: dict[UUID, UUID],
) -> None:
    for row in src.query(VariationNom).order_by(VariationNom.id.asc()).all():
        student_id = student_map.get(row.etudiant_id)
        if student_id is None:
            continue

        existing = (
            tgt.query(VariationNom)
            .filter(VariationNom.etudiant_id == student_id, VariationNom.variation == row.variation)
            .first()
        )
        if existing is not None:
            if row.frequence is not None:
                existing.frequence = max(existing.frequence or 0, row.frequence)
            if row.derniere_utilisation and (
                existing.derniere_utilisation is None or row.derniere_utilisation > existing.derniere_utilisation
            ):
                existing.derniere_utilisation = row.derniere_utilisation
            continue

        new_id = _ensure_unique_id(tgt, VariationNom, row.id)
        created = VariationNom(
            id=new_id,
            etudiant_id=student_id,
            nom_canonique=row.nom_canonique,
            variation=row.variation,
            frequence=row.frequence,
            derniere_utilisation=row.derniere_utilisation,
        )
        _set_if_value(created, "created_at", row.created_at)
        tgt.add(created)
        tgt.flush()


def _merge_recherche_logs(
    src: Session,
    tgt: Session,
    student_map: dict[UUID, UUID],
) -> None:
    for row in src.query(RechercheNameLog).order_by(RechercheNameLog.id.asc()).all():
        student_id = student_map.get(row.etudiant_id) if row.etudiant_id else None
        new_id = _ensure_unique_id(tgt, RechercheNameLog, row.id)
        created = RechercheNameLog(
            id=new_id,
            etudiant_id=student_id,
            terme_recherche=row.terme_recherche,
            terme_normalise=row.terme_normalise,
            type_recherche=row.type_recherche,
            resultats_trouves=row.resultats_trouves,
            correction_utilisateur=row.correction_utilisateur,
            date_recherche=row.date_recherche,
        )
        tgt.add(created)
        tgt.flush()


def _merge_pending_cases(
    src: Session,
    tgt: Session,
    student_map: dict[UUID, UUID],
) -> None:
    for row in src.query(PendingMatriculeCase).order_by(PendingMatriculeCase.id.asc()).all():
        if tgt.query(PendingMatriculeCase.id).filter(PendingMatriculeCase.case_id == row.case_id).first() is not None:
            continue

        student_id = student_map.get(row.student_id) if row.student_id else None
        new_id = _ensure_unique_id(tgt, PendingMatriculeCase, row.id)
        created = PendingMatriculeCase(
            id=new_id,
            case_id=row.case_id,
            status=row.status,
            student_id=student_id,
            nom=row.nom,
            prenom=row.prenom,
            annee_univ=row.annee_univ,
            generated_matricule=row.generated_matricule,
            source=row.source,
            alternative_generated_matricules=row.alternative_generated_matricules,
            merged_duplicate_case_ids=row.merged_duplicate_case_ids,
            resolved_matricule=row.resolved_matricule,
            created_at=row.created_at,
            resolved_at=row.resolved_at,
        )
        tgt.add(created)
        tgt.flush()


def _merge_conflicts(
    src: Session,
    tgt: Session,
    student_map: dict[UUID, UUID],
) -> None:
    for row in src.query(MatriculeConflictCase).order_by(MatriculeConflictCase.id.asc()).all():
        if tgt.query(MatriculeConflictCase.id).filter(MatriculeConflictCase.conflict_id == row.conflict_id).first() is not None:
            continue

        candidate_id = student_map.get(row.candidate_student_id) if row.candidate_student_id else None
        owner_id = student_map.get(row.owner_student_id) if row.owner_student_id else None
        if row.candidate_student_id and candidate_id is None:
            continue
        if row.owner_student_id and owner_id is None:
            continue

        new_id = _ensure_unique_id(tgt, MatriculeConflictCase, row.id)
        created = MatriculeConflictCase(
            id=new_id,
            conflict_id=row.conflict_id,
            created_at=row.created_at,
            status=row.status,
            reason=row.reason,
            provided_matricule=row.provided_matricule,
            candidate_student_id=candidate_id,
            owner_student_id=owner_id,
            candidate_student_snapshot=row.candidate_student_snapshot,
            owner_student_snapshot=row.owner_student_snapshot,
            context=row.context,
            resolution=row.resolution,
            resolved_at=row.resolved_at,
        )
        tgt.add(created)
        tgt.flush()


def _merge_one_source(source_url: str, target_url: str, source_label: str, dry_run: bool) -> None:
    source_engine = create_database_engine(source_url)
    target_engine = create_database_engine(target_url)
    SourceSession = sessionmaker(bind=source_engine, autoflush=False, autocommit=False, future=True)
    TargetSession = sessionmaker(bind=target_engine, autoflush=False, autocommit=False, future=True)

    with SourceSession() as src, TargetSession() as tgt:
        programme_map: dict[UUID, UUID] = {}
        annee_map: dict[UUID, UUID] = {}
        formation_map: dict[UUID, UUID] = {}
        groupe_map: dict[UUID, UUID] = {}
        periode_map: dict[UUID, UUID] = {}
        matiere_map: dict[UUID, UUID] = {}
        module_map: dict[UUID, UUID] = {}
        student_map: dict[UUID, UUID] = {}
        inscription_map: dict[UUID, UUID] = {}
        inscription_periode_map: dict[UUID, UUID] = {}
        resultat_map: dict[UUID, UUID] = {}

        _merge_programmes(src, tgt, programme_map)
        _merge_annees(src, tgt, annee_map)
        _merge_formations(src, tgt, formation_map, programme_map, annee_map)
        _merge_groupes(src, tgt, groupe_map, formation_map)
        _merge_periodes(src, tgt, periode_map, programme_map)
        _merge_matieres(src, tgt, matiere_map)
        _merge_modules(src, tgt, module_map, matiere_map, periode_map)
        _merge_students(src, tgt, student_map, source_label)
        _merge_inscriptions(src, tgt, inscription_map, student_map, formation_map, groupe_map)
        _merge_inscription_periodes(src, tgt, inscription_periode_map, inscription_map, periode_map, groupe_map)
        _merge_resultats(src, tgt, resultat_map, inscription_periode_map, module_map)
        _merge_variations(src, tgt, student_map)
        _merge_recherche_logs(src, tgt, student_map)
        _merge_pending_cases(src, tgt, student_map)
        _merge_conflicts(src, tgt, student_map)

        if dry_run:
            tgt.rollback()
        else:
            tgt.commit()

    source_engine.dispose()
    target_engine.dispose()


def _parse_sources(raw: str | None) -> list[str]:
    if not raw:
        return []
    return [item.strip() for item in raw.split(",") if item.strip()]


def main() -> int:
    parser = argparse.ArgumentParser(description="Merge multiple PostgreSQL databases into one target database.")
    parser.add_argument("--sources", help="Comma-separated source DATABASE_URL values.")
    parser.add_argument("--target", help="Target DATABASE_URL. Defaults to DATABASE_URL env var.")
    parser.add_argument("--dry-run", action="store_true", help="Run merge without committing changes.")
    args = parser.parse_args()

    target_url = (args.target or os.getenv("MERGE_TARGET_URL") or os.getenv("DATABASE_URL") or "").strip()
    if not target_url:
        raise SystemExit("Target DATABASE_URL is required. Set DATABASE_URL or MERGE_TARGET_URL.")

    source_urls = _parse_sources(args.sources or os.getenv("MERGE_SOURCE_URLS"))
    if not source_urls:
        raise SystemExit("No sources found. Set MERGE_SOURCE_URLS or pass --sources.")

    for idx, source_url in enumerate(source_urls, start=1):
        label = f"source_{idx}"
        _merge_one_source(source_url, target_url, label, args.dry_run)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
