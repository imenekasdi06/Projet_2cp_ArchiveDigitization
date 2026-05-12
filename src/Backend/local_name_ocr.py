from __future__ import annotations

import logging
import importlib
import os
import re
import threading
import unicodedata
from dataclasses import dataclass
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)

try:
    PaddleOCR = importlib.import_module("paddleocr").PaddleOCR
except Exception:  # pragma: no cover - optional runtime dependency
    PaddleOCR = None

try:  # pragma: no cover - optional runtime dependency
    KMeans = importlib.import_module("sklearn.cluster").KMeans
except Exception:  # pragma: no cover - scikit-learn is optional
    KMeans = None


MIN_NAME_TEXT_LENGTH = 3
NAME_HEADER_MARKERS = (
    "nom",
    "prenom",
    "name",
    "etudiant",
    "etudiante",
    "student",
)
NON_NAME_MARKERS = (
    "moy",
    "rang",
    "decision",
    "semestre",
    "module",
    "note",
    "abs",
    "coef",
    "annuel",
    "promotion",
    "matiere",
    "matricule",
)
_OCR_INSTANCE: Any = None
_OCR_LOCK = threading.Lock()
_OCR_INIT_FAILED = False
_OCR_DISABLED_LOGGED = False


@dataclass(slots=True)
class OcrLine:
    text: str
    y_center: int
    box: tuple[int, int, int, int]


@dataclass(slots=True)
class OcrDetection:
    text: str
    score: float
    box: tuple[int, int, int, int]

    @property
    def y_center(self) -> int:
        return (self.box[1] + self.box[3]) // 2


@dataclass(slots=True)
class OcrRow:
    y_center: int
    detections: list[OcrDetection]


def _clean_text(value: Any) -> str:
    if value is None:
        return ""
    return str(value).strip()


def _normalize_spaces(text: str) -> str:
    return re.sub(r"\s+", " ", _clean_text(text))


def _strip_accents(text: str) -> str:
    normalized = unicodedata.normalize("NFD", _clean_text(text))
    return "".join(ch for ch in normalized if unicodedata.category(ch) != "Mn")


def _normalize_name_candidate(text: str) -> str:
    cleaned = _strip_accents(text).upper()
    cleaned = cleaned.replace("â€˜", "'").replace("â€™", "'").replace("`", "'")
    cleaned = re.sub(r"[^A-Z ,'-]", "", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" ,'-")
    return cleaned


def _normalize_digits(text: str) -> str:
    return "".join(ch for ch in _clean_text(text) if ch.isdigit())


def _split_name(text: str) -> tuple[str, str]:
    clean = _normalize_name_candidate(text)
    if not clean:
        return "", ""
    comma_parts = [part.strip() for part in clean.split(",") if part.strip()]
    if len(comma_parts) >= 2:
        return comma_parts[0], " ".join(comma_parts[1:])
    parts = clean.split()
    if len(parts) == 1:
        return parts[0], ""
    return parts[0], " ".join(parts[1:])


def _looks_like_name_text(text: str) -> bool:
    normalized = _normalize_name_candidate(text)
    if len(normalized) < MIN_NAME_TEXT_LENGTH:
        return False
    lowered = _strip_accents(text).lower()
    if any(marker in lowered for marker in NON_NAME_MARKERS):
        return False
    if re.fullmatch(r"[\d\s.,/:-]+", normalized):
        return False
    tokens = [token for token in normalized.split(" ") if token]
    if len(tokens) > 4:
        return False
    if len(re.findall(r"[A-Z]", normalized)) < 3:
        return False
    return True


def _looks_like_matricule_text(text: str) -> bool:
    digits = _normalize_digits(text)
    return len(digits) >= 5 and len(digits) <= 10


def _compute_box(points: list[list[float]] | tuple[tuple[float, float], ...]) -> tuple[int, int, int, int]:
    xs = [int(round(point[0])) for point in points]
    ys = [int(round(point[1])) for point in points]
    return min(xs), min(ys), max(xs), max(ys)


def _get_paddle_ocr() -> Any | None:
    global _OCR_INSTANCE, _OCR_INIT_FAILED, _OCR_DISABLED_LOGGED

    if _OCR_INSTANCE is not None:
        return _OCR_INSTANCE
    if _OCR_INIT_FAILED or PaddleOCR is None:
        return None

    # Optional hard switch to disable local OCR quickly without uninstalling packages.
    enabled = str(os.getenv("LOCAL_NAME_OCR_ENABLED", "true")).strip().lower()
    if enabled not in {"1", "true", "yes", "on"}:
        _OCR_INIT_FAILED = True
        if not _OCR_DISABLED_LOGGED:
            logger.info("Local name OCR disabled by LOCAL_NAME_OCR_ENABLED.")
            _OCR_DISABLED_LOGGED = True
        return None

    # Fast preflight: if paddle runtime is missing, avoid costly PaddleOCR init attempts.
    try:
        import paddle  # type: ignore  # pragma: no cover - runtime availability check only
        _ = paddle
    except Exception:
        _OCR_INIT_FAILED = True
        if not _OCR_DISABLED_LOGGED:
            logger.warning(
                "PaddleOCR unavailable, local name OCR disabled: dependency 'paddlepaddle' is not installed."
            )
            _OCR_DISABLED_LOGGED = True
        return None

    with _OCR_LOCK:
        if _OCR_INSTANCE is not None:
            return _OCR_INSTANCE
        if _OCR_INIT_FAILED or PaddleOCR is None:
            return None
        try:
            try:
                _OCR_INSTANCE = PaddleOCR(
                    use_doc_orientation_classify=False,
                    use_doc_unwarping=False,
                    use_textline_orientation=False,
                    lang="fr",
                )
            except TypeError:
                _OCR_INSTANCE = PaddleOCR(use_angle_cls=False, lang="fr", show_log=False)
        except Exception as exc:  # pragma: no cover - depends on local runtime
            _OCR_INIT_FAILED = True
            if not _OCR_DISABLED_LOGGED:
                logger.warning("PaddleOCR unavailable, local name OCR disabled: %s", exc)
                _OCR_DISABLED_LOGGED = True
            return None
    return _OCR_INSTANCE


def run_paddle_ocr(image_path: str | Path) -> list[OcrDetection]:
    source = Path(image_path)
    if not source.exists():
        return []

    ocr = _get_paddle_ocr()
    if ocr is None:
        return []

    try:
        if hasattr(ocr, "predict"):
            result = ocr.predict(str(source))
        else:
            result = ocr.ocr(str(source), cls=False)
    except Exception as exc:  # pragma: no cover - depends on local runtime
        logger.warning("PaddleOCR prediction failed for %s: %s", source, exc)
        return []

    detections: list[OcrDetection] = []

    for page in result or []:
        if hasattr(page, "rec_texts"):
            rec_texts = list(getattr(page, "rec_texts", []) or [])
            rec_scores = list(getattr(page, "rec_scores", []) or [])
            dt_polys = list(getattr(page, "dt_polys", []) or [])
            count = min(len(rec_texts), len(rec_scores), len(dt_polys))

            for idx in range(count):
                text = _normalize_spaces(rec_texts[idx])
                if not text:
                    continue
                try:
                    score = float(rec_scores[idx])
                except Exception:
                    score = 0.0
                box = _compute_box(dt_polys[idx])
                detections.append(OcrDetection(text=text, score=score, box=box))
            continue

        if isinstance(page, list):
            for item in page:
                if not isinstance(item, (list, tuple)) or len(item) < 2:
                    continue
                points = item[0]
                rec = item[1]
                if not isinstance(rec, (list, tuple)) or not rec:
                    continue
                text = _normalize_spaces(rec[0] if len(rec) > 0 else "")
                if not text:
                    continue
                try:
                    score = float(rec[1]) if len(rec) > 1 else 0.0
                except Exception:
                    score = 0.0
                box = _compute_box(points)
                detections.append(OcrDetection(text=text, score=score, box=box))

    detections.sort(key=lambda item: (item.box[1], item.box[0]))
    return detections


def _crop_box_for_page(page_type: str, width: int, height: int) -> tuple[int, int, int, int]:
    if page_type == "student":
        return (0, int(height * 0.02), int(width * 0.28), int(height * 0.96))
    if page_type == "single_student":
        return (0, int(height * 0.02), int(width * 0.32), int(height * 0.24))
    if page_type == "resultats_annonce":
        return (0, int(height * 0.10), int(width * 0.35), int(height * 0.96))
    if page_type == "multiple_students":
        return (0, int(height * 0.18), int(width * 0.28), int(height * 0.96))
    return (0, 0, width, height)


def _box_intersects_region(
    box: tuple[int, int, int, int],
    region: tuple[int, int, int, int],
) -> bool:
    left, top, right, bottom = box
    region_left, region_top, region_right, region_bottom = region
    return not (
        right < region_left
        or left > region_right
        or bottom < region_top
        or top > region_bottom
    )


def _merge_boxes(boxes: list[tuple[int, int, int, int]]) -> list[tuple[int, int, int, int]]:
    if not boxes:
        return []
    merged: list[tuple[int, int, int, int]] = []
    for box in sorted(boxes, key=lambda item: (item[1], item[0])):
        left, top, right, bottom = box
        attached = False
        for index, current in enumerate(merged):
            cl, ct, cr, cb = current
            horizontal_gap = max(0, max(left - cr, cl - right))
            vertical_gap = max(0, max(top - cb, ct - bottom))
            overlap_y = min(bottom, cb) - max(top, ct)
            if overlap_y >= -8 and horizontal_gap <= 24 and vertical_gap <= 18:
                merged[index] = (min(cl, left), min(ct, top), max(cr, right), max(cb, bottom))
                attached = True
                break
        if not attached:
            merged.append(box)
    return merged


def _box_center_x(box: tuple[int, int, int, int]) -> float:
    return (float(box[0]) + float(box[2])) / 2.0


def _name_text_score(text: str) -> float:
    lowered = _strip_accents(text).lower()
    score = 0.0
    if _looks_like_name_text(text):
        score += 2.0
    if any(marker in lowered for marker in NAME_HEADER_MARKERS):
        score += 1.5
    if _looks_like_matricule_text(text):
        score -= 1.5
    if any(marker in lowered for marker in NON_NAME_MARKERS):
        score -= 1.0
    return score


def _fit_1d_kmeans(values: list[float], k: int) -> tuple[list[int], list[float], float]:
    if not values:
        return [], [], 0.0
    if k <= 1 or len(values) == 1:
        center = sum(values) / float(len(values))
        labels = [0 for _ in values]
        inertia = sum((value - center) ** 2 for value in values)
        return labels, [center], inertia

    ordered = sorted(values)
    if KMeans is not None:
        try:  # pragma: no cover - depends on local runtime
            model = KMeans(n_clusters=k, random_state=0, n_init=10)
            labels = list(model.fit_predict([[value] for value in values]))
            centers = [float(center[0]) for center in model.cluster_centers_]
            inertia = float(model.inertia_)
            return labels, centers, inertia
        except Exception:
            pass

    # Lightweight 1D k-means fallback for environments without scikit-learn.
    centers: list[float] = []
    for index in range(k):
        position = int(round((len(ordered) - 1) * index / float(max(1, k - 1))))
        centers.append(float(ordered[position]))

    labels = [0 for _ in values]
    for _ in range(24):
        clusters = [[] for _ in range(k)]
        for index, value in enumerate(values):
            label = min(range(k), key=lambda cluster_index: abs(value - centers[cluster_index]))
            labels[index] = label
            clusters[label].append(value)

        updated_centers = [
            (sum(cluster_values) / float(len(cluster_values)) if cluster_values else centers[index])
            for index, cluster_values in enumerate(clusters)
        ]
        if max(abs(old - new) for old, new in zip(centers, updated_centers)) < 0.5:
            centers = updated_centers
            break
        centers = updated_centers

    inertia = sum((value - centers[labels[index]]) ** 2 for index, value in enumerate(values))
    return labels, centers, inertia


def _cluster_detections_by_x(
    detections: list[OcrDetection],
    region: tuple[int, int, int, int] | None = None,
    image_size: tuple[int, int] | None = None,
    max_clusters: int = 5,
) -> tuple[list[OcrDetection], list[int], list[float]]:
    relevant = [detection for detection in detections if not region or _box_intersects_region(detection.box, region)]
    if not relevant:
        return [], [], []

    x_values = [_box_center_x(detection.box) for detection in relevant]
    cluster_cap = min(max_clusters, len(x_values))
    if cluster_cap <= 1:
        return relevant, [0 for _ in relevant], [sum(x_values) / float(len(x_values))]

    best_labels, best_centers, best_inertia = _fit_1d_kmeans(x_values, 1)
    previous_inertia = best_inertia

    for k in range(2, cluster_cap + 1):
        labels, centers, inertia = _fit_1d_kmeans(x_values, k)
        improvement = (previous_inertia - inertia) / max(previous_inertia, 1e-6)
        if (k == 2 and improvement < 0.25) or (k > 2 and improvement < 0.18):
            break
        best_labels, best_centers, best_inertia = labels, centers, inertia
        previous_inertia = inertia

    ordered = sorted(range(len(best_centers)), key=lambda index: best_centers[index])
    remap = {label: new_index for new_index, label in enumerate(ordered)}
    normalized_labels = [remap[label] for label in best_labels]
    normalized_centers = [best_centers[label] for label in ordered]

    return relevant, normalized_labels, normalized_centers


def _select_name_column_detections(
    detections: list[OcrDetection],
    region: tuple[int, int, int, int] | None = None,
    image_size: tuple[int, int] | None = None,
    page_type: str | None = None,
) -> list[OcrDetection]:
    width = image_size[0] if image_size else None
    if width:
        hard_left_boundary = max(0, int(width * 0.01))
        hard_right_boundary = min(max(int(width * 0.16), 140), 260)
        left_span = min(max(int(width * 0.10), 120), 220)
    else:
        hard_left_boundary = 0
        hard_right_boundary = 220
        left_span = 160

    relevant = []
    for detection in detections:
        if region and not _box_intersects_region(detection.box, region):
            continue
        if hard_right_boundary is not None and detection.box[2] > hard_right_boundary:
            continue
        if hard_left_boundary is not None and detection.box[0] < hard_left_boundary:
            continue
        relevant.append(detection)

    if not relevant:
        return []

    # Keep only true identity text boxes, not whole rows.
    relevant = [
        detection
        for detection in relevant
        if _looks_like_name_text(detection.text) or any(marker in _strip_accents(detection.text).lower() for marker in NAME_HEADER_MARKERS)
    ]

    if not relevant:
        return []

    selected_min_center = min(_box_center_x(detection.box) for detection in relevant)
    selected = [
        detection
        for detection in relevant
        if _box_center_x(detection.box) <= selected_min_center + left_span
    ]
    return selected or relevant


def _load_image_region(
    image_path: str | Path,
    page_type: str,
) -> tuple[tuple[int, int, int, int] | None, tuple[int, int] | None]:
    source = Path(image_path)
    if not source.exists():
        return None, None
    try:
        from PIL import Image

        with Image.open(source) as img:
            return _crop_box_for_page(page_type, img.width, img.height), (img.width, img.height)
    except Exception:
        return None, None


def _build_rows(
    detections: list[OcrDetection],
    region: tuple[int, int, int, int] | None = None,
) -> list[OcrRow]:
    rows: list[OcrRow] = []
    for detection in detections:
        if region and not _box_intersects_region(detection.box, region):
            continue
        matched = False
        for row in rows:
            if abs(row.y_center - detection.y_center) <= 16:
                row.detections.append(detection)
                centers = [item.y_center for item in row.detections]
                row.y_center = int(sum(centers) / len(centers))
                matched = True
                break
        if not matched:
            rows.append(OcrRow(y_center=detection.y_center, detections=[detection]))

    for row in rows:
        row.detections.sort(key=lambda item: item.box[0])
    rows.sort(key=lambda row: row.y_center)
    return rows


def _identity_column_right_boundary(
    detections: list[OcrDetection],
    region: tuple[int, int, int, int] | None,
    image_size: tuple[int, int] | None,
    page_type: str | None = None,
) -> int | None:
    if image_size is None:
        return None
    width, _height = image_size
    if region is None:
        region = (0, 0, width, image_size[1])

    selected_column = _select_name_column_detections(detections, region, image_size)
    if selected_column:
        rights = [
            detection.box[2]
            for detection in selected_column
            if _looks_like_name_text(detection.text)
            or any(marker in _strip_accents(detection.text).lower() for marker in NAME_HEADER_MARKERS)
        ]
        if not rights:
            rights = [detection.box[2] for detection in selected_column]
        if rights:
            cap_fraction = 0.28
            if page_type == "multiple_students":
                cap_fraction = 0.20
            elif page_type in {"student", "single_student"}:
                cap_fraction = 0.24
            elif page_type == "resultats_annonce":
                cap_fraction = 0.26
            return min(int(max(rights) + width * 0.04), int(width * cap_fraction))

    header_rights = [
        detection.box[2]
        for detection in detections
        if _box_intersects_region(detection.box, region)
        and any(marker in _strip_accents(detection.text).lower() for marker in NAME_HEADER_MARKERS)
    ]
    if header_rights:
        cap_fraction = 0.28
        if page_type == "multiple_students":
            cap_fraction = 0.20
        elif page_type in {"student", "single_student"}:
            cap_fraction = 0.24
        elif page_type == "resultats_annonce":
            cap_fraction = 0.26
        return min(int(max(header_rights) + width * 0.04), int(width * cap_fraction))

    candidate_rights = [
        detection.box[2]
        for detection in detections
        if _box_intersects_region(detection.box, region)
        and _looks_like_name_text(detection.text)
        and detection.box[0] <= int(width * 0.28)
    ]
    if candidate_rights:
        candidate_rights.sort()
        index = min(len(candidate_rights) - 1, max(0, int(len(candidate_rights) * 0.8)))
        cap_fraction = 0.28
        if page_type == "multiple_students":
            cap_fraction = 0.20
        elif page_type in {"student", "single_student"}:
            cap_fraction = 0.24
        elif page_type == "resultats_annonce":
            cap_fraction = 0.26
        return min(int(candidate_rights[index] + width * 0.03), int(width * cap_fraction))

    return int(width * 0.42)


def _identity_detections(
    detections: list[OcrDetection],
    region: tuple[int, int, int, int] | None,
    identity_right_boundary: int | None,
) -> list[OcrDetection]:
    result: list[OcrDetection] = []
    for detection in detections:
        if region and not _box_intersects_region(detection.box, region):
            continue
        if identity_right_boundary is not None and detection.box[0] > identity_right_boundary:
            continue
        if not _looks_like_name_text(detection.text):
            continue
        result.append(detection)
    return result


def _merge_line_boxes(detections: list[OcrDetection]) -> tuple[int, int, int, int]:
    left = min(item.box[0] for item in detections)
    top = min(item.box[1] for item in detections)
    right = max(item.box[2] for item in detections)
    bottom = max(item.box[3] for item in detections)
    return left, top, right, bottom


def _detections_to_lines(
    detections: list[OcrDetection],
    region: tuple[int, int, int, int] | None = None,
    identity_right_boundary: int | None = None,
) -> list[OcrLine]:
    grouped: dict[int, list[OcrDetection]] = {}
    for detection in _identity_detections(detections, region, identity_right_boundary):
        bucket = int(round(detection.y_center / 12.0))
        grouped.setdefault(bucket, []).append(detection)

    lines: list[OcrLine] = []
    for bucket in sorted(grouped):
        ordered = sorted(grouped[bucket], key=lambda item: item.box[0])
        merged = _normalize_spaces(" ".join(item.text for item in ordered))
        normalized = _normalize_name_candidate(merged)
        if normalized:
            lines.append(
                OcrLine(
                    text=normalized,
                    y_center=bucket * 12,
                    box=_merge_line_boxes(ordered),
                )
            )
    return lines


def detect_name_regions(image_path: str | Path, page_type: str | None = None) -> list[tuple[int, int, int, int]]:
    source = Path(image_path)
    if not source.exists():
        return []

    detections = run_paddle_ocr(source)
    if not detections:
        return []

    page_type = _clean_text(page_type)
    if page_type:
        region, image_size = _load_image_region(source, page_type)
    else:
        region, image_size = None, None

    if page_type in {"student", "single_student", "multiple_students", "resultats_annonce"}:
        selected_column = _select_name_column_detections(detections, region, image_size, page_type=page_type)
        if selected_column:
            return [detection.box for detection in selected_column]

    identity_right_boundary = _identity_column_right_boundary(detections, region, image_size, page_type=page_type)
    candidate_boxes = [line.box for line in _detections_to_lines(detections, region, identity_right_boundary)]
    return _merge_boxes(candidate_boxes)


def _student_anchor_map(
    students: list[dict[str, Any]],
    rows: list[OcrRow],
    region: tuple[int, int, int, int] | None,
    candidate_lines: list[OcrLine],
) -> list[float]:
    if not students:
        return []

    if candidate_lines:
        top = min(line.y_center for line in candidate_lines)
        bottom = max(line.y_center for line in candidate_lines)
    elif region:
        top = region[1]
        bottom = region[3]
    else:
        top = 0
        bottom = max((row.y_center for row in rows), default=0)

    if len(students) == 1:
        anchors = [float((top + bottom) / 2.0)]
    else:
        step = max(12.0, (bottom - top) / float(max(1, len(students) - 1)))
        anchors = [float(top + index * step) for index in range(len(students))]

    row_centers = [row.y_center for row in rows]
    for index, student in enumerate(students):
        matricule = _normalize_digits(student.get("matricule"))
        if not matricule:
            continue
        for row in rows:
            row_digits = [_normalize_digits(detection.text) for detection in row.detections]
            if matricule in row_digits:
                anchors[index] = float(row.y_center)
                break

    for index in range(1, len(anchors)):
        if anchors[index] <= anchors[index - 1]:
            anchors[index] = anchors[index - 1] + 12.0

    if row_centers:
        minimum = min(row_centers)
        maximum = max(row_centers)
        anchors = [min(max(anchor, minimum), maximum) for anchor in anchors]

    return anchors


def _assign_lines_to_students(
    students: list[dict[str, Any]],
    lines: list[OcrLine],
    rows: list[OcrRow],
    region: tuple[int, int, int, int] | None,
) -> list[list[OcrLine]]:
    if not students:
        return []

    grouped: list[list[OcrLine]] = [[] for _ in students]
    if not lines:
        return grouped

    anchors = _student_anchor_map(students, rows, region, lines)
    if not anchors:
        return grouped

    for line in lines:
        distances = [abs(anchor - line.y_center) for anchor in anchors]
        target_index = distances.index(min(distances))
        grouped[target_index].append(line)

    for group in grouped:
        group.sort(key=lambda item: item.y_center)
    return grouped


def _fill_student_name_fields(student: dict[str, Any], lines: list[OcrLine]) -> dict[str, Any]:
    updated = dict(student)
    current_nom = _clean_text(updated.get("nom"))
    current_prenom = _clean_text(updated.get("prenom"))

    if not lines:
        return updated

    texts = [line.text for line in lines if line.text]
    if not texts:
        return updated

    if len(texts) >= 2:
        if not current_nom:
            updated["nom"] = texts[0]
        if not current_prenom:
            updated["prenom"] = texts[1]
    else:
        nom_guess, prenom_guess = _split_name(texts[0])
        if not current_nom and nom_guess:
            updated["nom"] = nom_guess
        if not current_prenom and prenom_guess:
            updated["prenom"] = prenom_guess
        if not _clean_text(updated.get("nom")):
            updated["nom"] = texts[0]

    if not _clean_text(updated.get("prenom")) and _clean_text(updated.get("nom")):
        nom_guess, prenom_guess = _split_name(_clean_text(updated.get("nom")))
        if nom_guess:
            updated["nom"] = nom_guess
        if prenom_guess:
            updated["prenom"] = prenom_guess

    return updated


def _extract_lines_for_page(
    image_path: str | Path,
    page_type: str,
) -> tuple[list[OcrLine], list[OcrRow], tuple[int, int, int, int] | None]:
    source = Path(image_path)
    if not source.exists():
        return [], [], None

    detections = run_paddle_ocr(source)
    if not detections:
        return [], [], None

    region, image_size = _load_image_region(source, page_type)
    rows = _build_rows(detections, region=None)
    identity_right_boundary = _identity_column_right_boundary(detections, region, image_size, page_type=page_type)
    lines = _detections_to_lines(detections, region, identity_right_boundary)
    return lines, rows, region


def merge_local_name_ocr(page_result: dict[str, Any] | None, image_path: str | Path) -> dict[str, Any] | None:
    if not isinstance(page_result, dict):
        return page_result

    merged = dict(page_result)
    page_type = _clean_text(merged.get("type"))
    if not page_type:
        return merged

    lines, rows, region = _extract_lines_for_page(image_path, page_type)
    if not lines:
        return merged

    if page_type == "single_student":
        student = dict(merged.get("student") or {})
        if not _clean_text(student.get("name")):
            student["name"] = lines[0].text
        merged["student"] = student
        merged["local_name_ocr"] = {"lines": [line.text for line in lines], "applied": True}
        return merged

    if page_type == "multiple_students":
        students = [dict(item) for item in (merged.get("students") or [])]
        if not students:
            return merged

        grouped_lines = _assign_lines_to_students(students, lines, rows, region)
        updated_students = [
            _fill_student_name_fields(student, grouped_lines[index] if index < len(grouped_lines) else [])
            for index, student in enumerate(students)
        ]

        merged["students"] = updated_students
        merged["local_name_ocr"] = {"lines": [line.text for line in lines], "applied": True}
        return merged

    if page_type == "resultats_annonce":
        students = [dict(item) for item in (merged.get("students") or [])]
        if not students:
            return merged

        grouped_lines = _assign_lines_to_students(students, lines, rows, region)
        updated_students: list[dict[str, Any]] = []
        for index, student in enumerate(students):
            candidate_lines = grouped_lines[index] if index < len(grouped_lines) else []
            if candidate_lines:
                student = _fill_student_name_fields(student, candidate_lines[:1])
            updated_students.append(student)

        merged["students"] = updated_students
        merged["local_name_ocr"] = {"lines": [line.text for line in lines], "applied": True}
        return merged

    return merged
