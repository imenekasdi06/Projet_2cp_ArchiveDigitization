# projet_2cp
numerisation des archives

## Requirements
- Python 3.11+
- Poppler (required by `pdf2image`)

## Python libraries
Install the libraries needed by `test.py`:
```bash
pip install -r requirements1.txt
```

## Configure API key
Windows (cmd, current session):
```cmd
set GEMINI_API_KEY=YOUR_KEY
```

Windows (persistent):
```cmd
setx GEMINI_API_KEY "YOUR_KEY"
```
Close and reopen the terminal after `setx`.

## Run
```cmd
python test.py data\yourfile.pdf --output output.json
```
## Image to PDF 
-Useful to transform images to pdf because some uploaded documents are images 
-to proceed , run : 
```bash
python image_to_pdf.py "C:\path\to\image\image.png" -o output.pdf
```
-the code works with any image extension (png jpeg...) , just put the path to the image and the name of the output pdf .

## FastAPI backend (stage 1 + 2)
Install dependencies:
```cmd
pip install -r requirements1.txt
```

Database setup (PostgreSQL full cutover):
- Create a local `env.env` (recommended): copy `env.example` -> `env.env` and set `DATABASE_URL`.
	- Note: `env.env` is intentionally ignored by git (see `.gitignore`), so every teammate must create it locally.
- Or set `DATABASE_URL` in the same terminal/session before launching the API.
- Apply migrations: `alembic upgrade head`
- If migrating old local data from SQLite/JSONL, run:
	- `python scripts/migrate_sqlite_to_postgres.py`
- Full guide: `POSTGRESQL_CUTOVER.md`

Quick connectivity check:
```cmd
python scripts/diagnose_db_connection.py
```

Run API server:
```cmd
uvicorn src.Backend.api:app --reload
```

Endpoints:
- `GET /health`
- `POST /extract/pdf` (multipart form-data with `file` as PDF, optional `operation_id`)
- `POST /extract/pdfs` (multipart form-data with `files` as multiple PDFs, optional `operation_id`)
- `GET /extract/progress/{operation_id}` (live per-page extraction progress)
- `GET /extract/completed?limit=50` (returns latest completed extracted files with per-page results)
- `POST /verify/students/save` (JSON payload from human verification step)
- `POST /verify/validation-record/save` (persist full edited Validation record into normalized relational tables)
- `GET /matricules/pending/check` (find pending temporary matricules that can now be reconciled)
- `POST /matricules/pending/apply?preview=true|false` (preview or apply reconciliation)
- `GET /matricules/pending/conflicts` (fetch only conflict cases for manual review)

Database startup behavior:
- On API startup, the backend initializes PostgreSQL tables.
- If `pending_matricules.jsonl` or `matricule_conflicts.jsonl` legacy files exist and SQL tables are empty, data is bootstrapped automatically once.

Batch behavior for verification workflow:
- Every request gets a `batch_id`.
- Response contains `results[]` with one extraction output per uploaded file.
- Each file item contains per-page mapped extraction data ready to show page image + JSON during human verification.
- Response now also includes `batch_processing_progress` for all uploaded files combined.
- Each file item now includes `processing_progress` with:
	- `processed_pages`, `failed_pages`, `total_pages`
	- `processed_percentage` (example: `90.0`)
	- `message` (example: `90% pages processed (18/20)`)

Sample response (`POST /extract/pdfs`):
```json
{
	"batch_id": "batch_20260316_101010_ab12cd34",
	"total_files": 2,
	"processed_files": 2,
	"failed_files": 0,
	"batch_processing_progress": {
		"processed_pages": 36,
		"failed_pages": 4,
		"total_pages": 40,
		"processed_percentage": 90.0,
		"message": "90% pages processed (36/40)"
	},
	"results": [
		{
			"upload": {
				"original_filename": "archive_1978.pdf",
				"saved_path": "tmp/uploads/batch_.../file_a/archive_1978.pdf",
				"bytes": 1450000
			},
			"status": "ok",
			"processing_progress": {
				"processed_pages": 18,
				"failed_pages": 2,
				"total_pages": 20,
				"processed_percentage": 90.0,
				"message": "90% pages processed (18/20)"
			},
			"extraction": {
				"file_path": "tmp/uploads/batch_.../file_a/archive_1978.pdf",
				"run_dir": "tmp/extractions/archive_1978_20260316_101011",
				"pages_dir": "tmp/extractions/archive_1978_20260316_101011/pages",
				"total_pages": 20,
				"ok_pages": 18,
				"failed_pages": 2,
				"pages": [
					{
						"page_number": 1,
						"image_path": "tmp/extractions/.../pages/page_0001.png",
						"status": "ok",
						"attempt": 1,
						"api_key_suffix": "A1B2",
						"result": {"type": "single student"},
						"error": null
					}
				]
			},
			"error": null
		}
	]
}
```

Sample response (`POST /extract/pdf`):
```json
{
	"batch_id": "batch_20260316_111111_ef56gh78",
	"operation_id": "op_doc_...",
	"total_files": 1,
	"processed_files": 1,
	"failed_files": 0,
	"batch_processing_progress": {
		"processed_pages": 9,
		"failed_pages": 1,
		"total_pages": 10,
		"processed_percentage": 90.0,
		"message": "90% pages processed (9/10)"
	},
	"results": [
		{
			"status": "ok",
			"processing_progress": {
				"processed_pages": 9,
				"failed_pages": 1,
				"total_pages": 10,
				"processed_percentage": 90.0,
				"message": "90% pages processed (9/10)"
			}
		}
	]
}
```

Sample response (`GET /extract/progress/op_doc_...`):
```json
{
	"operation_id": "op_doc_1711111111111",
	"status": "processing",
	"stage": "extracting",
	"file_name": "archive_1978.pdf",
	"total_pages": 20,
	"processed_pages": 12,
	"failed_pages": 1,
	"processed_percentage": 60.0,
	"message": "60% pages processed (12/20)",
	"updated_at": "2026-03-23T11:20:10"
}
```

Sample response (`GET /extract/completed?limit=2`):
```json
{
	"count": 2,
	"records": [
		{
			"id": "batch_20260322_102030_ab12cd34::archive_1978.pdf",
			"batch_id": "batch_20260322_102030_ab12cd34",
			"file_name": "archive_1978.pdf",
			"processed_at": "2026-03-22T10:20:45",
			"status": "ok",
			"total_pages": 20,
			"ok_pages": 18,
			"failed_pages": 2,
			"pages": [
				{
					"page_number": 1,
					"status": "ok",
					"image_path": "tmp/extractions/.../pages/page_0001.png",
					"result": {"type": "single_student"},
					"error": null
				}
			]
		}
	]
}
```

Multiple API keys for quota/rate limits:
```cmd
set GEMINI_API_KEYS=KEY_1,KEY_2,KEY_3
```
If not set, backend falls back to `GEMINI_API_KEY`.

## Frontend integration (Digitization + Validation)

### Shared API client
- File: `Front/Js/apiClient.js`
- Global object: `window.DigitizationApiClient`
- Methods:
	- `health()`
	- `extractPdf(file, operationId)`
	- `extractPdfs(files, operationId)`
	- `getExtractionProgress(operationId)`
	- `getCompletedExtractions(limit)`
	- `saveVerifiedStudents(payload)`

Base URL behavior:
- Stored in browser `localStorage` key: `apiBaseUrl`
- Default: `http://127.0.0.1:8000`

### Digitization page
- File: `Front/Js/Digitization.js`
- Validates selected files (PDF only, max 100MB each)
- Uploads files to backend and polls `/extract/progress/{operation_id}` for real page-synced progress
- Saves completed extraction records to browser `localStorage` key: `completedExtractions`

### Validation page
- File: `Front/Js/Validation.js`
- Loads completed records from backend first (`GET /extract/completed`)
- Falls back to local `completedExtractions` if backend is unavailable
- Queue list shows completed files and per-file processed pages
- Pagination updates per selected document using extracted page mapping
- Edit mode allows correction of extracted rows, then saves to `POST /verify/students/save`

### Script order in HTML
- `Front/Html/Digitization.html`:
	- `../Js/apiClient.js`
	- `../Js/Digitization.js`
- `Front/Html/Validation.html`:
	- `../Js/apiClient.js`
	- `../Js/Validation.js`

### Quick run flow
1. Start backend:
	 ```cmd
	 uvicorn src.Backend.api:app --reload
	 ```
2. Open `Front/Html/Digitization.html` and upload PDFs.
3. Open `Front/Html/Validation.html` to review page-level extracted results and save validated students.

## Matricule strategy (missing matricule cases)
Implemented helpers in [src/services/matricule_service.py](src/services/matricule_service.py).

Rules:
- If OCR provides matricule, use it.
- If matricule is missing and student is **not first year**, search existing DB by `nom + prenom` (and optional `date_naissance`).
- If still not found, generate a **temporary unique matricule** (`TMP-...`) and append case to `tmp/pending_matricules.jsonl` for later review.
- If student is **first year**, generate a final unique matricule (`ETU-...`).

Main function to call during save step:
- `resolve_student_matricule(...)`

Pending reconciliation helper:
- `check_pending_cases_against_database(...)` returns candidates where a better matricule is now found in DB after importing additional years.

Verification save endpoint payload example:
```json
{
	"annee_univ": "1978-1979",
	"students": [
		{
			"nom": "BOUBAKER",
			"prenom": "AHMED",
			"matricule": null,
			"is_first_year": false,
			"date_naissance": "1958-04-21",
			"lieu_naissance": "Tlemcen",
			"sexe": "M"
		}
	]
}
```

Behavior of `POST /verify/students/save`:
- Creates/updates `etudiant` records.
- Resolves matricule using rules (`provided`, `history`, `generated_first_year`, `generated_temporary`).
- Returns per-student status and includes `pending_case` when temporary matricule is generated.

Reconciliation apply endpoint:
- Preview mode (safe, no DB/file writes):
	- `POST /matricules/pending/apply?preview=true`
- Apply mode (updates DB + marks pending cases as resolved):
	- `POST /matricules/pending/apply?preview=false`

Response contains:
- `updates` (cases to apply / applied)
- `conflicts` (manual intervention needed)
- `unchanged` (no match yet or already aligned)

## Branch database merge workflow (team-safe)
When two branches both changed `src/Database/database.db` and `tmp/pending_matricules.jsonl`, do not resolve conflicts manually.

Use:
```cmd
python scripts/merge_branch_data.py ^
  --base-db path\to\branchA\database.db ^
  --incoming-db path\to\branchB\database.db ^
  --output-db tmp\merged\database.db ^
  --base-pending path\to\branchA\pending_matricules.jsonl ^
  --incoming-pending path\to\branchB\pending_matricules.jsonl ^
  --output-pending tmp\merged\pending_matricules.jsonl ^
  --report-file tmp\merged\merge_report.json
```
Optional conflict policy:
- add `--prefer-incoming` to let incoming DB values win when both sides have different non-empty values for the same logical row.

What this script does:
- Merges relational tables in FK-safe order and remaps IDs across all child tables.
- Upserts by logical unique keys (for example matricule, programme code, formation composite key).
- Treats `annee_universitaire` uniqueness as `(annee, date_debut, date_fin)` so same label can exist across different academic years.
- Preserves links (`inscription -> inscription_periode -> resultat`) without FK breakage.
- Produces a JSON report with detected data conflicts and FK check results.
- Merges pending matricule files and collapses duplicate pending cases for the same identity/year.

Important save logic updates:
- SQLite foreign keys are now forced `ON` for every app DB connection (`src/services/database.py`).
- Pending matricule append now deduplicates existing open identity cases and reuses the existing temporary matricule (`src/services/matricule_service.py`).

## Notes
- If you get a Poppler error, install Poppler and add it to PATH.

# Problems solved

- Integrated full Validation-to-DB persistence pipeline from edited records (not OCR-only snapshots).
- Added backend endpoint `POST /verify/validation-record/save` and wired frontend calls to it.
- Extended Validation save payload to include edited academic and decision fields (`avg/rank/decision/stage/diploma`).
- Implemented relational mapping/upsert flow for Programme, AnneeUniversitaire, Formation, Groupe, PeriodeProgramme, Inscription, InscriptionPeriode, Matiere, Module, and Resultat.
- Added `table_de_matieres` ingestion into `matiere/module` catalog used by student results linking.
- Added detailed sync report in backend response (`created/updated` actions per entity and per student/resultat).
- Added a visible Sync Report panel in Validation UI under the bottom row with status, summary, and detailed sync preview.
- Updated `matiere` uniqueness model from `code` only to `(code, title, coefficient)`.
- Added SQLite startup migration for existing databases to align with new `matiere` uniqueness.
- Enabled DB writes by default for testing (`ALLOW_DB_WRITES=true` by default, env still overrides).

# Files Changed

- `src/services/validation_db_integration.py`
- `src/Backend/api.py`
- `src/services/database.py`
- `src/Database/models.py`
- `Front/Js/apiClient.js`
- `Front/Js/Validation.js`
- `Front/Html/Validation.html`
- `Front/Css/Validation.css`
- `README.md`

# What remains to do

- Run an end-to-end test batch (single-student + multiple-students + table_de_matieres) and verify row counts in each target table.
- Add a dry-run mode for `/verify/validation-record/save` to preview writes without committing.
- Add robust integration tests for the mapping rules (especially annual/semester fields and group resolution).
- Show collapsible per-student details in Sync Report UI (instead of text preview only).
- Add a DB backup/rollback script before large production imports.
