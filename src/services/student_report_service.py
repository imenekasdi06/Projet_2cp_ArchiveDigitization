from __future__ import annotations

import json
import textwrap
import tempfile
import zipfile
from copy import deepcopy
from pathlib import Path
from typing import Any
from xml.etree import ElementTree as ET

W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
XML_NS = "http://www.w3.org/XML/1998/namespace"
NS = {"w": W_NS}

ET.register_namespace("w", W_NS)

PROJECT_ROOT = Path(__file__).resolve().parents[2]
TEMPLATE_PATH = PROJECT_ROOT / "relevee.docx"
DEBUG_DIR = PROJECT_ROOT / "tmp" / "reports"
DEBUG_DOCX_PATH = DEBUG_DIR / "student_report_last.docx"
DEBUG_PDF_PATH = DEBUG_DIR / "student_report_last.pdf"
DEBUG_JSON_PATH = DEBUG_DIR / "student_report_last.json"


def _w(tag: str) -> str:
    return f"{{{W_NS}}}{tag}"


def _clean_text(value: Any) -> str:
    return str(value or "").strip()


def _format_number(value: Any, digits: int = 2) -> str:
    if value is None:
        return ""
    try:
        number = float(value)
    except (TypeError, ValueError):
        return _clean_text(value)
    formatted = f"{number:.{digits}f}"
    return formatted.rstrip("0").rstrip(".") if "." in formatted else formatted


def _format_score(value: Any) -> str:
    return _format_number(value, digits=2)


def _normalize_period_label(label: Any) -> str:
    raw = _clean_text(label).lower()
    if not raw:
        return "S1"
    if raw in {"s1", "semester 1", "semestre 1", "sem 1", "semester i"}:
        return "S1"
    if raw in {"s2", "semester 2", "semestre 2", "sem 2", "semester ii"}:
        return "S2"
    if "1" in raw:
        return "S1"
    if "2" in raw:
        return "S2"
    return raw.upper()


def _build_subject_key(module: dict[str, Any]) -> str:
    code = _clean_text(module.get("module") or module.get("code") or module.get("subject"))
    subject = _clean_text(module.get("subject") or module.get("title"))
    return f"{code}::{subject}" if subject else code


def _strip_semester_suffix(value: str) -> str:
    """Remove S1/S2/Sem1/Sem2 suffixes from module codes to enable merging across semesters."""
    raw = _clean_text(value)
    if not raw:
        return raw
    # remove trailing _S1, _S2, _SEM1, _SEM2, (S1), (S2), etc.
    raw_upper = raw.upper()
    for suffix in ["_S2", "_S1", "_SEM2", "_SEM1", " S2", " S1", "(S2)", "(S1)", " SEM2", " SEM1"]:
        if raw_upper.endswith(suffix):
            return raw[: len(raw) - len(suffix)].rstrip()
    return raw


def _build_subject_label(module: dict[str, Any]) -> str:
    code = _clean_text(module.get("module") or module.get("code"))
    subject = _clean_text(module.get("subject") or module.get("title"))
    if code and subject and code.lower() != subject.lower():
        return f"{code} - {subject}"
    return code or subject or "N/A"


def _display_subject_name(module: dict[str, Any]) -> str:
    """Return a cleaned display name for a module using the subject/title when possible.
    Strip semester suffixes and any leading code/abbreviation before a dash.
    """
    subject = _clean_text(module.get("subject") or module.get("title") or "")
    if not subject:
        # fallback to code/name
        subject = _clean_text(module.get("module") or module.get("code") or "")
    subject = _strip_semester_suffix(subject)
    # if the subject contains a ' - ' delimiter, take the right-most part (actual full name)
    if " - " in subject:
        subject = subject.split(" - ")[-1]
    # also trim any leading code-like tokens followed by a space and a dash-free name
    # e.g. "ANA_S1_400 METHO D ANALYSE" -> keep full string; conservative approach
    return subject or "N/A"


def _compute_graduation_year_from_admitted_end_years(admitted_end_years: list[int]) -> str:
    admitted_unique = sorted(set(int(value) for value in admitted_end_years if value is not None))
    if len(admitted_unique) >= 5:
        return str(admitted_unique[4])
    if len(admitted_unique) == 4:
        return str(admitted_unique[3])
    return "N/A"


def _extract_specialization(programme_code: str | None) -> str:
    code = _clean_text(programme_code)
    if not code:
        return "N/A"
    specialization = code
    while specialization and specialization[0].isdigit():
        specialization = specialization[1:]
    specialization = specialization.lstrip("-_ ")
    return specialization or code


def _normalize_decision(value: Any) -> str:
    return _clean_text(value).lower()


def _format_academic_year_label(value: Any) -> str:
    return _clean_text(value) or "N/A"


def _format_program_label(profile: dict[str, Any]) -> str:
    level = _clean_text(
        profile.get("selected_level")
        or profile.get("level")
        or profile.get("study_level")
        or profile.get("year_level")
    )
    program_code = _clean_text(
        profile.get("specialization")
        or profile.get("program_code")
        or profile.get("programme_code")
        or profile.get("program")
    )
    if level and level != "N/A" and program_code and program_code != "N/A":
        return f"{level}-{program_code}"
    return program_code or level or "N/A"


def _build_subject_rows(profile: dict[str, Any]) -> list[dict[str, Any]]:
    # step 1: collect all modules from all periods, merging across semesters
    rows: dict[str, dict[str, Any]] = {}
    period_map = {"S1": "coef_s1", "S2": "coef_s2"}
    note_map = {"S1": "note_s1", "S2": "note_s2"}

    for period in profile.get("periods") or []:
        sem = _normalize_period_label(period.get("label"))
        for module in period.get("modules") or []:
            # use stripped code/subject as key to merge across semesters
            code_stripped = _strip_semester_suffix(module.get("module") or module.get("code") or "")
            subject_stripped = _strip_semester_suffix(module.get("subject") or module.get("title") or "")
            # use the full subject/title (not abbreviation) as the canonical key for merging across semesters
            key = subject_stripped or code_stripped
            
            row = rows.setdefault(
                key,
                {
                    # use cleaned subject name for display (no abbreviations or suffixes)
                    "module": _display_subject_name(module),
                    "coef_s1": "",
                    "note_s1": "",
                    "coef_s2": "",
                    "note_s2": "",
                    "average": "",
                    "_order": len(rows),
                },
            )
            if not row.get("module") or row["module"] == "N/A":
                row["module"] = _display_subject_name(module)

            coef_field = period_map.get(sem)
            note_field = note_map.get(sem)
            if coef_field:
                row[coef_field] = _format_number(module.get("coef"))
            if note_field:
                row[note_field] = _format_score(module.get("final"))

    # step 2: compute averages as (note_s1 + note_s2) / 2 if both exist
    subject_rows: list[dict[str, Any]] = []
    for row in rows.values():
        note_s1_str = row.get("note_s1", "").strip()
        note_s2_str = row.get("note_s2", "").strip()
        
        # parse notes
        note_s1 = None
        note_s2 = None
        try:
            if note_s1_str:
                note_s1 = float(note_s1_str)
        except (TypeError, ValueError):
            pass
        try:
            if note_s2_str:
                note_s2 = float(note_s2_str)
        except (TypeError, ValueError):
            pass
        
        # calculate average
        if note_s1 is not None and note_s2 is not None:
            avg = (note_s1 + note_s2) / 2.0
            row["average"] = _format_score(avg)
        elif note_s1 is not None:
            row["average"] = _format_score(note_s1)
        elif note_s2 is not None:
            row["average"] = _format_score(note_s2)
        else:
            row["average"] = ""
        
        subject_rows.append(row)

    subject_rows.sort(key=lambda item: (item.get("_order", 0), item.get("module", "")))
    for row in subject_rows:
        row.pop("_order", None)
    return subject_rows


def _build_summary_rows(profile: dict[str, Any]) -> list[dict[str, Any]]:
    note_de_stage = profile.get("note_de_stage")
    decision_final = _clean_text(profile.get("decision_final") or profile.get("jury_decision") or profile.get("overall_result"))
    remarks_parts: list[str] = []
    if note_de_stage is not None and _clean_text(note_de_stage):
        remarks_parts.append(f"Note de stage: {_format_score(note_de_stage)}")
    if decision_final:
        remarks_parts.append(f"Decision finale: {decision_final}")
    remarks = " | ".join(remarks_parts)

    return [
        {
            "label": "Semester 1",
            "average": _format_score(profile.get("moyenne_s1")),
            "rank": _clean_text(profile.get("rank_s1")),
            "remarks": remarks,
        },
        {
            "label": "Semester 2",
            "average": _format_score(profile.get("moyenne_s2")),
            "rank": _clean_text(profile.get("rank_s2")),
            "remarks": "",
        },
        {
            "label": "GENERAL",
            "average": _format_score(profile.get("moyenne_general")),
            "rank": _clean_text(profile.get("rank_general")),
            "remarks": "",
        },
    ]


def _text_nodes(cell: ET.Element) -> list[ET.Element]:
    return cell.findall(".//w:t", NS)


def _cell_paragraphs(cell: ET.Element) -> list[ET.Element]:
    return cell.findall("./w:p", NS)


def _clear_cell(cell: ET.Element) -> None:
    for child in list(cell):
        if child.tag != _w("tcPr"):
            cell.remove(child)


def _new_paragraph(text: str = "") -> ET.Element:
    paragraph = ET.Element(_w("p"))
    run = ET.SubElement(paragraph, _w("r"))
    text_element = ET.SubElement(run, _w("t"))
    if text.startswith(" ") or text.endswith(" "):
        text_element.set(f"{{{XML_NS}}}space", "preserve")
    text_element.text = text
    return paragraph


def _write_cell_lines(cell: ET.Element, lines: list[str] | tuple[str, ...]) -> None:
    _clear_cell(cell)
    content = [str(line) for line in lines] if lines else [""]
    for index, line in enumerate(content):
        paragraph = _new_paragraph(line)
        if index:
            cell.append(paragraph)
        else:
            cell.append(paragraph)


def _set_cell_text(cell: ET.Element, text: str) -> None:
    _write_cell_lines(cell, [text])


def _get_cell_text(cell: ET.Element) -> str:
    texts = [node.text or "" for node in _text_nodes(cell)]
    return "".join(texts).strip()


def _table_texts(table: ET.Element) -> list[list[str]]:
    rows: list[list[str]] = []
    for row in table.findall("./w:tr", NS):
        cells = []
        for cell in row.findall("./w:tc", NS):
            cells.append(_get_cell_text(cell))
        rows.append(cells)
    return rows


def _normalize_text(value: str) -> str:
    return " ".join(_clean_text(value).lower().split())


def _find_table_index(tables: list[ET.Element], predicate) -> int | None:
    for index, table in enumerate(tables):
        if predicate(_table_texts(table)):
            return index
    return None


def _find_subject_table_index(tables: list[ET.Element]) -> int | None:
    return _find_table_index(
        tables,
        lambda rows: any(_normalize_text(cell) == "subjects" for row in rows[:1] for cell in row)
        and any(_normalize_text(cell) == "semester 1" for row in rows[:1] for cell in row),
    )


def _find_summary_table_index(tables: list[ET.Element]) -> int | None:
    return _find_table_index(
        tables,
        lambda rows: any(_normalize_text(cell) == "summary" for row in rows for cell in row)
        and any(_normalize_text(cell) == "average" for row in rows[:1] for cell in row),
    )


def _find_first_table_index(tables: list[ET.Element]) -> int | None:
    return 0 if tables else None


def _ensure_row_count(table: ET.Element, desired_rows: int, prototype_index: int = 2) -> None:
    rows = table.findall("./w:tr", NS)
    if not rows:
        return
    prototype_index = max(0, min(prototype_index, len(rows) - 1))
    prototype = rows[prototype_index]
    while len(rows) < desired_rows:
        new_row = deepcopy(prototype)
        table.insert(len(rows), new_row)
        rows = table.findall("./w:tr", NS)


def _fill_first_table(table: ET.Element, profile: dict[str, Any]) -> None:
    rows = table.findall("./w:tr", NS)
    if len(rows) < 2:
        return

    first_row = rows[0].findall("./w:tc", NS)
    second_row = rows[1].findall("./w:tc", NS)

    values = [
        (first_row, 1, profile.get("last_name", "")),
        (first_row, 3, profile.get("first_name", "")),
        (first_row, 5, profile.get("matricule", "")),
        (second_row, 1, _format_program_label(profile)),
        (second_row, 3, profile.get("selected_academic_year", "")),
        (second_row, 5, profile.get("group", "")),
    ]

    for cells, index, value in values:
        if index < len(cells):
            _set_cell_text(cells[index], _clean_text(value) or "N/A")


def _fill_subject_table(table: ET.Element, subject_rows: list[dict[str, Any]], desired_rows: int | None = None) -> None:
    if subject_rows is None:
        subject_rows = []

    rows = table.findall("./w:tr", NS)
    if len(rows) < 3:
        return

    data_start = 2

    # determine how many subject rows to create: at least the number of merged subjects,
    # optionally enforce desired_rows (e.g., max(#S1, #S2)).
    desired = len(subject_rows)
    if desired_rows is not None:
        try:
            desired = max(desired, int(desired_rows))
        except Exception:
            pass

    required_rows = data_start + desired + 1
    _ensure_row_count(table, required_rows, prototype_index=data_start)
    rows = table.findall("./w:tr", NS)

    # fill provided subject rows
    for offset, subject in enumerate(subject_rows):
        row = rows[data_start + offset]
        cells = row.findall("./w:tc", NS)
        row_values = [
            subject.get("module", ""),
            subject.get("coef_s1", ""),
            subject.get("note_s1", ""),
            subject.get("coef_s2", ""),
            subject.get("note_s2", ""),
            subject.get("average", ""),
        ]
        for index, value in enumerate(row_values):
            if index < len(cells):
                _set_cell_text(cells[index], _clean_text(value))

    # pad up to desired with empty rows (no prototype text)
    for offset in range(len(subject_rows), desired):
        row = rows[data_start + offset]
        cells = row.findall("./w:tc", NS)
        for cell in cells:
            _set_cell_text(cell, "")

    # remove any trailing rows beyond the desired count
    rows = table.findall("./w:tr", NS)
    tail_start = data_start + desired
    while len(rows) > tail_start:
        last_row = rows[-1]
        try:
            table.remove(last_row)
        except Exception:
            break
        rows = table.findall("./w:tr", NS)


def _fill_summary_table(table: ET.Element, profile: dict[str, Any], summary_rows: list[dict[str, Any]]) -> None:
    rows = table.findall("./w:tr", NS)
    if len(rows) < 4:
        return

    row_targets = [1, 2, 3]
    for row_index, summary in zip(row_targets, summary_rows):
        cells = rows[row_index].findall("./w:tc", NS)
        if len(cells) > 0:
            _set_cell_text(cells[0], "SUMMARY" if row_index == 1 else "")
        if len(cells) > 1:
            _set_cell_text(cells[1], summary.get("label", ""))
        if len(cells) > 2:
            _set_cell_text(cells[2], summary.get("average", ""))
        if len(cells) > 3:
            _set_cell_text(cells[3], summary.get("rank", ""))
        if len(cells) > 4:
            _set_cell_text(cells[4], summary.get("remarks", ""))


def _insert_page_break_before(document_root: ET.Element, target: ET.Element) -> None:
    body = document_root.find("./w:body", NS)
    if body is None:
        return

    children = list(body)
    target_index = None

    # First check if target is directly in children
    try:
        target_index = children.index(target)
    except ValueError:
        # If not, find the container that holds the target table
        for idx, child in enumerate(children):
            if target in child.findall('.//w:tbl', NS):
                target_index = idx
                break

    if target_index is None:
        return

    page_break_paragraph = ET.Element(_w("p"))
    run = ET.SubElement(page_break_paragraph, _w("r"))
    ET.SubElement(run, _w("br"), {_w("type"): "page"})
    body.insert(target_index, page_break_paragraph)


def _swap_tables_in_body(document_root: ET.Element, table_a: ET.Element, table_b: ET.Element) -> None:
    """Swap the positions of two table elements or their containing elements in the document body."""
    body = document_root.find("./w:body", NS)
    if body is None:
        return

    children = list(body)
    idx_a = None
    idx_b = None

    # Find the direct children of body that contain these tables
    for idx, child in enumerate(children):
        tag = child.tag.split("}")[-1]
        # if child is a table, check directly
        if child is table_a:
            idx_a = idx
        elif child is table_b:
            idx_b = idx
        # if child is a container (sdt, etc), check if it contains the table
        elif child.findall('.//w:tbl', NS):
            if table_a in child.findall('.//w:tbl', NS):
                idx_a = idx
            if table_b in child.findall('.//w:tbl', NS):
                idx_b = idx

    if idx_a is None or idx_b is None or idx_a == idx_b:
        return

    # swap by replacing elements
    element_a = children[idx_a]
    element_b = children[idx_b]
    
    # rebuild the body with swapped order
    new_children = children[:min(idx_a, idx_b)] + \
                   ([element_b] if idx_a < idx_b else [element_a]) + \
                   children[min(idx_a, idx_b) + 1:max(idx_a, idx_b)] + \
                   ([element_a] if idx_a < idx_b else [element_b]) + \
                   children[max(idx_a, idx_b) + 1:]

    # rebuild the body
    for child in list(body):
        body.remove(child)
    for child in new_children:
        body.append(child)


def _move_element_after(document_root: ET.Element, element_to_move: ET.Element, reference_element: ET.Element) -> None:
    """Move element_to_move so it appears immediately after reference_element in the document body.
    Works with direct table elements or container elements that include tables.
    """
    body = document_root.find("./w:body", NS)
    if body is None:
        return

    children = list(body)
    src_idx = None
    ref_idx = None

    for idx, child in enumerate(children):
        # identify source
        if child is element_to_move or (child.findall('.//w:tbl', NS) and element_to_move in child.findall('.//w:tbl', NS)):
            src_idx = idx
        # identify reference
        if child is reference_element or (child.findall('.//w:tbl', NS) and reference_element in child.findall('.//w:tbl', NS)):
            ref_idx = idx

    if src_idx is None or ref_idx is None:
        return

    # if already immediately after, nothing to do
    if src_idx == ref_idx + 1:
        return

    # remove source element
    src_el = children[src_idx]
    # rebuild list without source
    new_children = [c for i, c in enumerate(children) if i != src_idx]

    # recompute insertion index for reference (if source was before reference, reference index shifts by -1)
    insert_at = ref_idx + (0 if src_idx < ref_idx else 1)

    new_children.insert(insert_at + 1, src_el)

    # write back
    for child in list(body):
        body.remove(child)
    for child in new_children:
        body.append(child)


def _find_body_child_index_containing(document_root: ET.Element, table_elem: ET.Element) -> int | None:
    body = document_root.find("./w:body", NS)
    if body is None:
        return None
    for idx, child in enumerate(list(body)):
        if child is table_elem or table_elem in child.findall('.//w:tbl', NS):
            return idx
    return None


def _insert_table_copy_after(document_root: ET.Element, table_elem: ET.Element, reference_child_index: int) -> int:
    """Insert a deep copy of table_elem into the document body immediately after reference_child_index.
    Returns the index where the copy was inserted (or -1 on failure).
    """
    body = document_root.find("./w:body", NS)
    if body is None:
        return -1
    try:
        new_table = deepcopy(table_elem)
    except Exception:
        return -1

    insert_at = reference_child_index + 1
    # ensure insert_at within bounds
    children = list(body)
    if insert_at < 0:
        insert_at = 0
    if insert_at > len(children):
        insert_at = len(children)

    body.insert(insert_at, new_table)
    return insert_at


def _remove_adjacent_empty_paragraphs_after_index(document_root: ET.Element, index: int) -> None:
    """Remove consecutive empty paragraph children immediately after the child at `index` in body."""
    body = document_root.find("./w:body", NS)
    if body is None:
        return
    children = list(body)
    i = index + 1
    # remove while i is in range and child is empty paragraph
    while i < len(children):
        child = children[i]
        tag = child.tag.split("}")[-1]
        if tag != "p":
            break
        texts = [t.text or "" for t in child.findall('.//w:t', NS)]
        if "".join(texts).strip():
            break
        try:
            body.remove(child)
        except Exception:
            pass
        children = list(body)
        # do not increment i because list shrank; keep same i to check next element


def _remove_container_holding_table(document_root: ET.Element, table_elem: ET.Element) -> None:
    """Remove the direct child of body that contains table_elem. If the table is itself a direct child, remove it."""
    body = document_root.find("./w:body", NS)
    if body is None:
        return
    for child in list(body):
        if child is table_elem or table_elem in child.findall('.//w:tbl', NS):
            try:
                body.remove(child)
            except Exception:
                pass
            return


def _trim_space_between_tables(document_root: ET.Element, first_table: ET.Element, summary_table: ET.Element) -> None:
    body = document_root.find("./w:body", NS)
    if body is None:
        return

    children = list(body)

    # find indexes of the container children that hold these table elements
    first_index = None
    summary_index = None
    for idx, child in enumerate(children):
        # does this child contain the first_table?
        if child is first_table or first_table in child.findall('.//w:tbl', NS):
            first_index = idx
        if child is summary_table or summary_table in child.findall('.//w:tbl', NS):
            summary_index = idx
    if first_index is None or summary_index is None:
        return
    if summary_index <= first_index:
        return
    # build a stable list of children to consider and remove or normalize
    to_remove = []
    to_clear_spacing = []
    for idx in range(first_index + 1, summary_index):
        child = children[idx]
        tag = child.tag.split("}")[-1]
        if tag == "p":
            texts = [t.text or "" for t in child.findall('.//w:t', NS)]
            combined = "".join(texts).strip()
            pPr = child.find('./w:pPr', NS)
            # remove empty paragraph nodes
            if not combined:
                to_remove.append(child)
                continue
            # if paragraph has spacing attributes but no visible text, remove spacing
            if pPr is not None:
                sp = pPr.find('./w:spacing', NS)
                if sp is not None:
                    # if this paragraph only contains spacing (no text), clear spacing
                    to_clear_spacing.append(sp)
        else:
            # container nodes
            if len(child.findall('.//w:tbl', NS)) == 0:
                texts = [t.text or '' for t in child.findall('.//w:t', NS)]
                if not ''.join(texts).strip():
                    to_remove.append(child)

    for el in to_remove:
        try:
            body.remove(el)
        except Exception:
            pass
    for sp in to_clear_spacing:
        for k in list(sp.attrib.keys()):
            sp.attrib.pop(k, None)


def _build_debug_payload(
    profile: dict[str, Any],
    tables: list[ET.Element],
    subject_rows: list[dict[str, Any]],
    summary_rows: list[dict[str, Any]],
    subject_table_index: int | None,
    summary_table_index: int | None,
) -> dict[str, Any]:
    return {
        "selected_academic_year": profile.get("selected_academic_year"),
        "periods_count": len(profile.get("periods") or []),
        "modules_counts": [len(period.get("modules") or []) for period in profile.get("periods") or []],
        "subject_rows_preview": subject_rows[:10],
        "summary_rows": summary_rows,
        "tables_count": len(tables),
        "table_headers": [_table_texts(table)[0] if _table_texts(table) else [] for table in tables],
        "subject_table_index": subject_table_index,
        "summary_table_index": summary_table_index,
        "subject_table_snapshot": _table_texts(tables[subject_table_index]) if subject_table_index is not None and subject_table_index < len(tables) else [],
        "summary_table_snapshot": _table_texts(tables[summary_table_index]) if summary_table_index is not None and summary_table_index < len(tables) else [],
        "remarks": profile.get("note_de_stage"),
    }


def _write_docx(output_path: Path, document_root: ET.Element, source_dir: Path) -> None:
    document_path = source_dir / "word" / "document.xml"
    ET.ElementTree(document_root).write(document_path, encoding="utf-8", xml_declaration=True)

    with zipfile.ZipFile(output_path, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for path in source_dir.rglob("*"):
            if path.is_file():
                archive.write(path, path.relative_to(source_dir).as_posix())


def build_student_report_docx(profile: dict[str, Any]) -> Path:
    if not TEMPLATE_PATH.exists():
        raise FileNotFoundError(f"Template not found: {TEMPLATE_PATH}")

    DEBUG_DIR.mkdir(parents=True, exist_ok=True)

    subject_rows = _build_subject_rows(profile)
    summary_rows = _build_summary_rows(profile)

    with tempfile.TemporaryDirectory() as temp_dir_name:
        temp_dir = Path(temp_dir_name)
        with zipfile.ZipFile(TEMPLATE_PATH, "r") as archive:
            archive.extractall(temp_dir)

        document_path = temp_dir / "word" / "document.xml"
        document_root = ET.parse(document_path).getroot()
        tables = document_root.findall(".//w:tbl", NS)

        first_table_index = _find_first_table_index(tables)
        subject_table_index = _find_subject_table_index(tables)
        summary_table_index = _find_summary_table_index(tables)

        # trim excess spacing/empty paragraphs between the first table and the summary container
        if first_table_index is not None and summary_table_index is not None:
            try:
                _trim_space_between_tables(document_root, tables[first_table_index], tables[summary_table_index])
            except Exception:
                pass

        if first_table_index is not None:
            _fill_first_table(tables[first_table_index], profile)
        # compute desired number of subject rows as max(#S1, #S2)
        s1_count = 0
        s2_count = 0
        for period in profile.get("periods") or []:
            sem = _normalize_period_label(period.get("label"))
            if sem == "S1":
                s1_count += len(period.get("modules") or [])
            elif sem == "S2":
                s2_count += len(period.get("modules") or [])
        desired_subject_rows = max(s1_count, s2_count)
        if subject_table_index is not None:
            _fill_subject_table(tables[subject_table_index], subject_rows, desired_rows=desired_subject_rows)
        if summary_table_index is not None:
            _fill_summary_table(tables[summary_table_index], profile, summary_rows)

        # Place summary table immediately after the personal table (first page)
        try:
            if first_table_index is not None and summary_table_index is not None:
                first_child_index = _find_body_child_index_containing(document_root, tables[first_table_index])
                if first_child_index is not None:
                    # insert a copy of the summary table directly after the first table
                    inserted_summary_idx = _insert_table_copy_after(document_root, tables[summary_table_index], first_child_index)
                    # remove empty paragraphs immediately after the personal table to avoid spacing
                    _remove_adjacent_empty_paragraphs_after_index(document_root, first_child_index)
                    # remove the original summary container from the template
                    _remove_container_holding_table(document_root, tables[summary_table_index])
                else:
                    inserted_summary_idx = None
            else:
                inserted_summary_idx = None
        except Exception:
            inserted_summary_idx = None

        # Insert a page break after the inserted summary so the next content starts on page 2,
        # then insert a copy of the modules (subjects) table immediately after that page break.
        try:
            if inserted_summary_idx is not None and subject_table_index is not None:
                body = document_root.find("./w:body", NS)
                if body is not None:
                    # insert page break paragraph right after the summary copy
                    page_break_paragraph = ET.Element(_w("p"))
                    run = ET.SubElement(page_break_paragraph, _w("r"))
                    ET.SubElement(run, _w("br"), {_w("type"): "page"})
                    body.insert(inserted_summary_idx + 1, page_break_paragraph)
                    # insert a copy of the subject/modules table after the page break
                    inserted_modules_idx = _insert_table_copy_after(document_root, tables[subject_table_index], inserted_summary_idx + 1)
                    # remove original subject container
                    _remove_container_holding_table(document_root, tables[subject_table_index])
        except Exception:
            pass

        debug_payload = _build_debug_payload(
            profile,
            tables,
            subject_rows,
            summary_rows,
            subject_table_index,
            summary_table_index,
        )

        _write_docx(DEBUG_DOCX_PATH, document_root, temp_dir)
        DEBUG_JSON_PATH.write_text(json.dumps(debug_payload, ensure_ascii=False, indent=2), encoding="utf-8")

        return DEBUG_DOCX_PATH


def build_student_report_pdf(profile: dict[str, Any]) -> bytes:
    # Build DOCX first using existing template logic
    docx_path = build_student_report_docx(profile)
    pdf_path = DEBUG_PDF_PATH

    # First try docx2pdf (requires MS Word on Windows)
    try:
        from docx2pdf import convert  # type: ignore
        try:
            convert(str(docx_path), str(pdf_path))
        except Exception as exc:  # pragma: no cover - runtime conversion issues
            raise RuntimeError(f"docx2pdf conversion failed: {exc}") from exc

        if not pdf_path.exists():
            raise RuntimeError("docx2pdf did not produce output file")

        return pdf_path.read_bytes()
    except ImportError:
        # Try LibreOffice/soffice if available
        try:
            import subprocess

            outdir = str(pdf_path.parent)
            cmd = ["soffice", "--headless", "--convert-to", "pdf", "--outdir", outdir, str(docx_path)]
            subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            if not pdf_path.exists():
                raise RuntimeError("LibreOffice conversion did not create output file")
            return pdf_path.read_bytes()
        except Exception:
            raise RuntimeError(
                "PDF conversion requires either the 'docx2pdf' package (with MS Word) or LibreOffice ('soffice') installed on the host."
            )
