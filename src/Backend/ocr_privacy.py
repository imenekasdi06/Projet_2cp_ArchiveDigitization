from __future__ import annotations

import copy
import tempfile
import unicodedata
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw

from src.Backend.local_name_ocr import detect_name_regions, run_paddle_ocr

MAX_GEMINI_IMAGE_DIMENSION = 2200
TABLE_DE_MATIERES_MARKERS = (
    "table de matieres",
    "table des matieres",
    "recapitulatif",
    "alphabetique",
    "ordre alphabetique",
    "deuxieme semestre",
    "premier semestre",
    "abrev",
    "libelle",
    "coef",
    "moyenne",
    "moy s1",
    "moy s2",
    "moy 1",
    "moy 2",
)
TABLE_DE_MATIERES_STRONG_MARKERS = (
    "abrev",
    "libelle",
    "coef",
    "moyenne",
    "moy s1",
    "moy s2",
)
STUDENT_PAGE_MARKERS = (
    "nom",
    "prenom",
    "matricule",
    "rang",
    "decision",
    "s1",
    "s2",
    "student",
)


def _generic_name_mask_rectangles(width: int, height: int) -> list[tuple[int, int, int, int]]:
    return [
        (0, int(height * 0.03), min(600, int(width * 0.35)), int(height * 0.18)),
        (0, int(height * 0.18), min(600, int(width * 0.28)), int(height * 0.98)),
    ]


def _fixed_student_mask_rectangles(width: int, height: int, mask_width: int = 600) -> list[tuple[int, int, int, int]]:
    band_width = min(mask_width, width)
    return [(0, 0, band_width, height)]


def _fallback_student_mask_rectangles(width: int, height: int) -> list[tuple[int, int, int, int]]:
    band_width = min(width, max(60, min(110, int(width * 0.05))))
    return [(0, 0, band_width, height)]


def _right_anchored_fallback_mask_rectangles(width: int, height: int) -> list[tuple[int, int, int, int]]:
    band_width = min(width, max(60, min(110, int(width * 0.05))))
    band_left = min(max(0, int(width * 0.12)), max(0, width - band_width))
    return [(band_left, 0, min(width, band_left + band_width), height)]


def _crop_left_for_student_regions(
    canvas: Image.Image,
    regions: list[tuple[int, int, int, int]],
    *,
    padding: int = 12,
    max_crop_ratio: float = 0.18,
) -> tuple[Image.Image, list[tuple[int, int, int, int]]]:
    if not regions:
        return canvas, []

    left_edge = min(left for left, _top, _right, _bottom in regions)
    max_crop = int(canvas.width * max_crop_ratio)
    crop_left = max(0, min(max_crop, left_edge - padding))
    if crop_left <= 0:
        return canvas, regions

    cropped = canvas.crop((crop_left, 0, canvas.width, canvas.height))
    shifted_regions = [
        (
            max(0, left - crop_left),
            top,
            max(0, right - crop_left),
            bottom,
        )
        for left, top, right, bottom in regions
        if right > crop_left
    ]
    return cropped, shifted_regions


def _estimate_left_crop_from_ocr(
    image_path: Path,
    *,
    max_crop_ratio: float = 0.18,
    padding: int = 12,
) -> int:
    detections = run_paddle_ocr(image_path)
    if not detections:
        return 0

    with Image.open(image_path) as img:
        width, _height = img.size

    candidate_lefts: list[int] = []
    for detection in detections:
        text = _normalize_ocr_text(detection.text)
        if len(text.strip()) < 2:
            continue
        # Ignore purely numeric fragments and very wide right-side annotations.
        alpha_count = sum(1 for ch in text if ch.isalpha())
        digit_count = sum(1 for ch in text if ch.isdigit())
        if alpha_count == 0 or alpha_count < digit_count:
            continue
        if detection.box[0] > int(width * 0.65):
            continue
        candidate_lefts.append(detection.box[0])

    if not candidate_lefts:
        return 0

    left_edge = min(candidate_lefts)
    max_crop = int(width * max_crop_ratio)
    crop_left = max(0, min(max_crop, left_edge - padding))
    return crop_left


def _estimate_left_crop_from_pixels(
    image_path: Path,
    *,
    max_crop_ratio: float = 0.22,
    dark_threshold: int = 220,
    window: int = 14,
    min_clear_ratio: float = 0.13,
) -> int:
    try:
        with Image.open(image_path) as img:
            gray = img.convert("L")
            width, height = gray.size
            max_crop = int(width * max_crop_ratio)
            if max_crop <= 0 or width <= 1:
                return 0

            top = int(height * 0.12)
            bottom = max(top + 1, int(height * 0.96))
            pixels = gray.load()

            column_ratios: list[float] = []
            for x in range(min(width, max_crop + window)):
                dark = 0
                total = 0
                for y in range(top, bottom):
                    total += 1
                    if pixels[x, y] <= dark_threshold:
                        dark += 1
                column_ratios.append(dark / float(total or 1))

            if not column_ratios:
                return 0

            smoothed: list[float] = []
            for index in range(len(column_ratios)):
                start = max(0, index - window + 1)
                values = column_ratios[start : index + 1]
                smoothed.append(sum(values) / float(len(values)))

            candidate = 0
            for index in range(window, len(smoothed) - window):
                local = smoothed[index : index + window]
                if len(local) < window:
                    break
                if sum(local) / float(len(local)) <= min_clear_ratio:
                    candidate = index
                    break

            if candidate <= 0:
                return 0

            return max(0, min(max_crop, candidate - 10))
    except Exception:
        return 0


def _detect_asterisk_column_x(
    image_path: Path,
    *,
    min_x_ratio: float = 0.05,
    max_x_ratio: float = 0.20,
    top_ratio: float = 0.18,
    bottom_ratio: float = 0.96,
    dark_threshold: int = 195,
    min_dark_ratio: float = 0.18,
    left_margin_width: int = 8,
) -> int | None:
    try:
        with Image.open(image_path) as img:
            gray = img.convert("L")
            width, height = gray.size
            start_x = max(0, int(width * min_x_ratio))
            end_x = min(width, max(start_x + 1, int(width * max_x_ratio)))
            top = max(0, int(height * top_ratio))
            bottom = max(top + 1, int(height * bottom_ratio))
            pixels = gray.load()

            ratios: list[float] = []
            for x in range(start_x, end_x):
                dark = 0
                total = 0
                for y in range(top, bottom):
                    total += 1
                    if pixels[x, y] <= dark_threshold:
                        dark += 1
                ratios.append(dark / float(total or 1))

            if not ratios:
                return None

            window = 7
            for index in range(len(ratios)):
                start = max(0, index - window + 1)
                segment = ratios[start : index + 1]
                if len(segment) < window:
                    continue
                if sum(segment) / float(len(segment)) < min_dark_ratio:
                    continue

                candidate_x = start_x + index
                left_start = max(0, candidate_x - left_margin_width)
                left_end = candidate_x
                left_total = 0
                left_bright = 0
                for x in range(left_start, left_end):
                    for y in range(top, bottom):
                        left_total += 1
                        if pixels[x, y] > 225:
                            left_bright += 1

                if left_total <= 0:
                    continue
                if (left_bright / float(left_total)) < 0.55:
                    continue

                return candidate_x

            return None
    except Exception:
        return None


def _has_letters_left_of_separator(
    image_path: Path,
    separator_x: int,
    *,
    margin: int = 18,
) -> bool:
    try:
        detections = run_paddle_ocr(image_path)
    except Exception:
        return False

    if not detections:
        return False

    limit = max(0, separator_x - margin)
    for detection in detections:
        text = _normalize_ocr_text(detection.text)
        if not any(ch.isalpha() for ch in text):
            continue
        if detection.box[2] <= limit:
            return True
    return False


def _left_region_is_dense(
    image_path: Path,
    separator_x: int,
    *,
    dark_threshold: int = 220,
    max_dark_ratio: float = 0.028,
) -> bool:
    try:
        with Image.open(image_path) as img:
            gray = img.convert("L")
            width, height = gray.size
            limit_x = max(0, min(width, separator_x))
            if limit_x <= 0:
                return False

            top = int(height * 0.10)
            bottom = int(height * 0.95)
            pixels = gray.load()
            dark = 0
            total = 0
            for x in range(0, limit_x):
                for y in range(top, bottom):
                    total += 1
                    if pixels[x, y] <= dark_threshold:
                        dark += 1

            return total > 0 and (dark / float(total)) >= max_dark_ratio
    except Exception:
        return False


def _expand_box(
    box: tuple[int, int, int, int],
    width: int,
    height: int,
    padding_x: int,
    padding_y: int,
) -> tuple[int, int, int, int]:
    left, top, right, bottom = box
    return (
        max(0, left - padding_x),
        max(0, top - padding_y),
        min(width, right + padding_x),
        min(height, bottom + padding_y),
    )


def _normalize_ocr_text(value: str) -> str:
    text = unicodedata.normalize("NFD", value.lower())
    text = "".join(ch for ch in text if unicodedata.category(ch) != "Mn")
    return (
        text.replace("Ã©", "e")
        .replace("Ã¨", "e")
        .replace("Ãª", "e")
        .replace("Ã ", "a")
        .replace("Ã¹", "u")
        .replace("Ã¯", "i")
        .replace("Ã´", "o")
    )


def _detect_mask_regions(
    image_path: Path,
    page_type: str | None = None,
) -> list[tuple[int, int, int, int]]:
    boxes = detect_name_regions(image_path, page_type=page_type)
    if not boxes:
        return []

    with Image.open(image_path) as img:
        width, height = img.size
    padding_x = max(12, int(width * 0.01))
    padding_y = max(8, int(height * 0.008))
    return [_expand_box(box, width, height, padding_x, padding_y) for box in boxes]


def _infer_page_kind(image_path: Path) -> str:
    detections = run_paddle_ocr(image_path)
    if not detections:
        return "student"

    normalized_texts = []
    for detection in detections:
        text = detection.text.lower()
        text = (
            text.replace("é", "e")
            .replace("è", "e")
            .replace("ê", "e")
            .replace("à", "a")
            .replace("ù", "u")
            .replace("ï", "i")
            .replace("ô", "o")
        )
        normalized_texts.append(text)
    joined = " ".join(normalized_texts)

    table_score = sum(1 for marker in TABLE_DE_MATIERES_MARKERS if marker in joined)
    student_score = sum(1 for marker in STUDENT_PAGE_MARKERS if marker in joined)

    # A table_de_matieres page should stay unmasked and be sent to Gemini as-is.
    if table_score >= 2 and table_score >= student_score:
        return "table_de_matieres"
    return "student"


def _infer_page_kind_strict(image_path: Path) -> str:
    detections = run_paddle_ocr(image_path)
    if not detections:
        return "student"

    with Image.open(image_path) as img:
        width, _height = img.size

    joined = " ".join(_normalize_ocr_text(detection.text) for detection in detections)
    table_score = sum(1 for marker in TABLE_DE_MATIERES_MARKERS if marker in joined)
    strong_table_score = sum(1 for marker in TABLE_DE_MATIERES_STRONG_MARKERS if marker in joined)
    student_score = sum(1 for marker in STUDENT_PAGE_MARKERS if marker in joined)

    left_short_alpha = 0
    right_numeric = 0
    for detection in detections:
        alpha_only = "".join(ch for ch in detection.text if ch.isalpha())
        numeric_only = "".join(ch for ch in detection.text if ch.isdigit() or ch == ".")
        if detection.box[0] <= int(width * 0.28) and 2 <= len(alpha_only) <= 6:
            left_short_alpha += 1
        if detection.box[0] >= int(width * 0.55) and len(numeric_only) >= 2:
            right_numeric += 1

    if strong_table_score >= 2 and table_score >= student_score:
        return "table_de_matieres"
    if strong_table_score >= 1 and right_numeric >= 2 and student_score <= 1:
        return "table_de_matieres"
    if left_short_alpha >= 3 and right_numeric >= 2:
        return "table_de_matieres"
    return "student"


def _resize_for_gemini(canvas: Image.Image) -> Image.Image:
    longest_side = max(canvas.width, canvas.height)
    if longest_side <= MAX_GEMINI_IMAGE_DIMENSION:
        return canvas

    scale = MAX_GEMINI_IMAGE_DIMENSION / float(longest_side)
    resized = (
        max(1, int(round(canvas.width * scale))),
        max(1, int(round(canvas.height * scale))),
    )
    return canvas.resize(resized, Image.Resampling.LANCZOS)


def _trim_left_margin(canvas: Image.Image, *, threshold: int = 245, padding: int = 8) -> Image.Image:
    gray = canvas.convert("L")
    dark = gray.point(lambda p: 255 if p < threshold else 0)
    bbox = dark.getbbox()
    if bbox is None:
        return canvas

    left = max(0, bbox[0] - padding)
    if left <= 0:
        return canvas

    # Keep the full height; we only want to pull the table toward the left edge.
    return canvas.crop((left, 0, canvas.width, canvas.height))


def _save_temp_png(canvas: Image.Image) -> Path:
    tmp = tempfile.NamedTemporaryFile(suffix=".png", delete=False)
    tmp_path = Path(tmp.name)
    tmp.close()
    canvas.save(tmp_path, "PNG")
    return tmp_path


def _pad_to_canvas(canvas: Image.Image, target_size: tuple[int, int] | None) -> Image.Image:
    if target_size is None:
        return canvas

    target_width, target_height = target_size
    if canvas.width == target_width and canvas.height == target_height:
        return canvas

    if canvas.width > target_width or canvas.height > target_height:
        # Shrink only if needed so the page still fits the common canvas.
        scale = min(target_width / float(canvas.width), target_height / float(canvas.height))
        resized = (
            max(1, int(round(canvas.width * scale))),
            max(1, int(round(canvas.height * scale))),
        )
        canvas = canvas.resize(resized, Image.Resampling.LANCZOS)

    background = Image.new("RGB", target_size, "white")
    offset_x = max(0, (target_width - canvas.width) // 2)
    offset_y = max(0, (target_height - canvas.height) // 2)
    background.paste(canvas, (offset_x, offset_y))
    return background


def _score_orientation(image_path: Path) -> tuple[int, float]:
    detections = run_paddle_ocr(image_path)
    if not detections:
        return 0, 0.0
    filtered = [item for item in detections if len(str(item.text or "").strip()) >= 2]
    if not filtered:
        return 0, 0.0
    return len(filtered), sum(item.score for item in filtered)


def _save_temp_candidate(canvas: Image.Image) -> Path:
    tmp = tempfile.NamedTemporaryFile(suffix=".png", delete=False)
    tmp_path = Path(tmp.name)
    tmp.close()
    canvas.save(tmp_path, "PNG")
    return tmp_path


def _normalize_orientation(raw_image_path: str | Path, *, use_ocr: bool = True) -> str:
    image_path = Path(raw_image_path)
    output_path = image_path.with_name(f"{image_path.stem}_prepared.png")

    with Image.open(image_path) as img:
        base = img.convert("RGB")
        if not use_ocr:
            # Fast path when layout is explicitly selected by user:
            # avoid OCR-based orientation scoring entirely.
            canvas = base
            if canvas.height > canvas.width:
                canvas = canvas.rotate(90, expand=True)
            canvas.save(output_path, "PNG")
            return str(output_path)

        candidates = [
            (0, base),
            (90, base.rotate(90, expand=True)),
            (270, base.rotate(270, expand=True)),
        ]
        scored_candidates: list[tuple[tuple[int, float, int], Image.Image]] = []

        for _angle, candidate in candidates:
            candidate_path = _save_temp_candidate(candidate)
            try:
                detection_count, score_sum = _score_orientation(candidate_path)
            finally:
                candidate_path.unlink(missing_ok=True)
            landscape_bonus = 1 if candidate.width >= candidate.height else 0
            score = (detection_count, score_sum, landscape_bonus)
            scored_candidates.append((score, candidate.copy()))

        if not scored_candidates:
            base.save(output_path, "PNG")
            return str(output_path)

        _, best_overall_canvas = max(scored_candidates, key=lambda item: item[0])
        landscape_candidates = [item for item in scored_candidates if item[1].width >= item[1].height]
        if landscape_candidates and best_overall_canvas.height > best_overall_canvas.width:
            _, best_canvas = max(landscape_candidates, key=lambda item: item[0])
            best_overall_canvas = best_canvas

        if best_overall_canvas.height > best_overall_canvas.width:
            best_overall_canvas = best_overall_canvas.rotate(90, expand=True)

        best_overall_canvas.save(output_path, "PNG")
        return str(output_path)


def _forced_single_student_top_band(width: int, height: int) -> tuple[int, int, int, int]:
    left = int(width * 0.05)
    right = int(width * 0.62)
    top = int(height * 0.14)
    bottom = int(height * 0.21)
    return (left, top, right, bottom)


def prepare_page_for_gemini(
    raw_image_path: str | Path,
    page_type: str | None = None,
    target_canvas_size: tuple[int, int] | None = None,
    file_layout_type: str | None = None,
) -> dict[str, str]:
    image_path = Path(raw_image_path)
    if not image_path.exists():
        return {
            "prepared_image_path": str(image_path),
            "masked_image_path": str(image_path),
        }

    effective_layout_type = str(file_layout_type or "").strip().lower()
    explicit_layout_mode = effective_layout_type in {"single_student_page", "multi_student_page"}
    prepared_image_path = Path(_normalize_orientation(image_path, use_ocr=not explicit_layout_mode))
    output_path = image_path.with_name(f"{image_path.stem}_gemini_masked.jpg")
    with Image.open(prepared_image_path) as img:
        canvas = img.convert("RGB")
        detected_page_type = "student" if explicit_layout_mode else (page_type or _infer_page_kind_strict(prepared_image_path))
        if detected_page_type == "table_de_matieres":
            canvas = _pad_to_canvas(canvas, target_canvas_size)
            canvas = _resize_for_gemini(canvas)
            canvas.save(output_path, "JPEG", quality=82, optimize=False)
            return {
                "prepared_image_path": str(prepared_image_path),
                "masked_image_path": str(output_path),
                "detected_page_type": detected_page_type,
            }

        draw = ImageDraw.Draw(canvas)

        if effective_layout_type == "single_student_page":
            draw.rectangle(_forced_single_student_top_band(canvas.width, canvas.height), fill="black")
        else:
            # Default and explicit multi-student mode keep historical vertical anonymization.
            trait_x = _detect_asterisk_column_x(prepared_image_path)
            if trait_x is None:
                mask_left = 0
            elif _has_letters_left_of_separator(prepared_image_path, trait_x) or _left_region_is_dense(prepared_image_path, trait_x):
                mask_left = 0
            else:
                mask_left = min(canvas.width - 1, trait_x + max(4, int(canvas.width * 0.005)))
            if mask_left == 0:
                mask_width = min(canvas.width, max(240, min(360, int(canvas.width * 0.16))))
            else:
                mask_width = min(canvas.width - mask_left, max(90, min(160, int(canvas.width * 0.065))))
            if mask_left < canvas.width and mask_width > 0:
                draw.rectangle((mask_left, 0, min(canvas.width, mask_left + mask_width), canvas.height), fill="black")
        canvas = _pad_to_canvas(canvas, target_canvas_size)
        canvas = _resize_for_gemini(canvas)
        canvas.save(output_path, "JPEG", quality=82, optimize=False)
    return {
        "prepared_image_path": str(prepared_image_path),
        "masked_image_path": str(output_path),
        "detected_page_type": detected_page_type,
    }


def anonymize_extraction_payload(payload: dict[str, Any]) -> dict[str, Any]:
    masked_payload = copy.deepcopy(payload)
    masked_payload["privacy_mode"] = "pre_masked_before_gemini"

    for page in masked_payload.get("pages") or []:
        raw_image_path = page.get("image_path")
        if not raw_image_path:
            continue
        page["privacy"] = {
            "enabled": True,
            "raw_image_path": raw_image_path,
            "ai_image_path": page.get("ai_image_path") or raw_image_path,
            "mode": "pre_masked_before_gemini",
        }
        page["privacy_mode"] = "pre_masked_before_gemini"

    return masked_payload


def build_public_extraction_payload(payload: dict[str, Any]) -> dict[str, Any]:
    public_payload = {
        "file_path": payload.get("file_path"),
        "run_dir": payload.get("run_dir"),
        "pages_dir": payload.get("pages_dir"),
        "total_pages": int(payload.get("total_pages", 0) or 0),
        "ok_pages": int(payload.get("ok_pages", 0) or 0),
        "failed_pages": int(payload.get("failed_pages", 0) or 0),
        "privacy_mode": "pre_masked_before_gemini",
        "pages": [],
    }

    for page in payload.get("pages") or []:
        privacy = page.get("privacy") or {}
        public_payload["pages"].append(
            {
                "page_number": int(page.get("page_number", 0) or 0),
                "image_path": privacy.get("raw_image_path") or page.get("image_path"),
                "status": page.get("status"),
                "attempt": page.get("attempt"),
                "api_key_suffix": page.get("api_key_suffix"),
                "result": copy.deepcopy(page.get("result")),
                "error": page.get("error"),
                "privacy_mode": "pre_masked_before_gemini",
            }
        )

    return public_payload


def build_public_completed_record(record: dict[str, Any]) -> dict[str, Any]:
    public_record = {
        "id": record.get("id"),
        "batch_id": record.get("batch_id"),
        "file_name": record.get("file_name"),
        "processed_at": record.get("processed_at"),
        "status": record.get("status"),
        "error": record.get("error"),
        "total_pages": int(record.get("total_pages", 0) or 0),
        "ok_pages": int(record.get("ok_pages", 0) or 0),
        "failed_pages": int(record.get("failed_pages", 0) or 0),
        "privacy_mode": "pre_masked_before_gemini",
        "pages": [],
    }

    for page in record.get("pages") or []:
        privacy = page.get("privacy") or {}
        public_record["pages"].append(
            {
                "page_number": int(page.get("page_number", 0) or 0),
                "status": page.get("status"),
                "image_path": privacy.get("raw_image_path") or page.get("image_path"),
                "result": copy.deepcopy(page.get("result")),
                "error": page.get("error"),
                "privacy_mode": "pre_masked_before_gemini",
            }
        )

    return public_record
