# Installation Guide (Updated)

This guide replaces the previous setup doc and reflects the current project structure.

## 1. Core Requirements

Required:
- Python 3.11+
- `pip`
- Git
- PostgreSQL 14+ (recommended 15/16)
- Poppler (required by PDF/image extraction utilities)

Backend runtime:
- FastAPI + Uvicorn (installed via `requirements1.txt`)
- Alembic migrations

Optional but recommended:
- pgAdmin 4 (database administration UI)
- VS Code + Python extension
- Postman/Insomnia for API testing

---

## 2. Clone Project

```bash
git clone <repository-url>
cd projet_2cp
```

---

## 3. Create and Activate Virtual Environment

macOS/Linux:
```bash
python3 -m venv venv
source venv/bin/activate
```

Windows (PowerShell):
```powershell
python -m venv venv
.\venv\Scripts\Activate.ps1
```

Windows (CMD):
```cmd
python -m venv venv
venv\Scripts\activate
```

---

## 4. Install Python Dependencies

```bash
pip install --upgrade pip
pip install -r requirements1.txt
```

---

## 5. Environment Configuration

Create/update your environment file (`env.env` or `.env` depending on your launch flow) with at least:

```env
DATABASE_URL=postgresql+psycopg2://postgres:postgres@127.0.0.1:5432/projet_2cp
ALLOW_DB_WRITES=true
```

If you use extraction features with Gemini, set one of:

```env
GEMINI_API_KEY=your_key
# or
GEMINI_API_KEYS=key1,key2,key3
```

---

## 6. PostgreSQL Setup

### 6.1 Install PostgreSQL
- Download installer: [PostgreSQL Downloads](https://www.postgresql.org/download/)
- During install, create a `postgres` password you remember.
- Keep default port `5432` unless you need custom networking.

### 6.2 Create Database
Using `psql`:

```sql
CREATE DATABASE projet_2cp;
```

Or from shell:

```bash
createdb -U postgres projet_2cp
```

### 6.3 Run Migrations

```bash
alembic upgrade head
```

Optional migration from old local sources:

```bash
python scripts/migrate_sqlite_to_postgres.py
```

---

## 7. pgAdmin 4 Setup (Optional but Recommended)

### 7.1 Install pgAdmin
- Download: [pgAdmin 4](https://www.pgadmin.org/download/)

### 7.2 Register Local Server
In pgAdmin:
1. `Add New Server`
2. **General** tab:
   - Name: `projet_2cp_local`
3. **Connection** tab:
   - Host: `127.0.0.1`
   - Port: `5432`
   - Maintenance DB: `postgres`
   - Username: `postgres`
   - Password: `<your-postgres-password>`

### 7.3 Verify Tables
Open:
- `Databases > projet_2cp > Schemas > public > Tables`

You should see tables created by Alembic.

---

## 8. Run Backend API

From project root (with venv active):

```bash
uvicorn src.Backend.api:app --reload
```

Health check:
- `GET http://127.0.0.1:8000/health`

---

## 9. Run Frontend

This project uses static HTML/CSS/JS under `Front/`.

Recommended (to avoid browser file restrictions):
- Serve with a local HTTP server instead of opening `file://` directly.

Example:

```bash
python -m http.server 5500
```

Then open:
- `http://127.0.0.1:5500/Front/Html/Dashboard.html`

---

## 10. Optional Installations

Useful additions:
- **Database tools**: DBeaver, TablePlus
- **API tools**: Postman/Insomnia
- **Python quality tools**:
  - `pip install black ruff mypy`
- **Process manager** for long sessions:
  - `tmux` (Linux/macOS)

---

## 11. Troubleshooting

### Backend request failed on frontend
- Ensure backend is running on port `8000`.
- Verify `DATABASE_URL` is valid.
- If needed, set browser localStorage `apiBaseUrl` to:
  - `http://127.0.0.1:8000`

### Migration errors
- Confirm PostgreSQL service is running.
- Verify DB exists and credentials are correct.
- Re-run:

```bash
alembic upgrade head
```

### No data shown on student pages
- Confirm DB has records.
- Check API directly:
  - `GET /students`
  - `GET /students/{id}/profile`

---

## 12. References

- Main project docs: `README.md`
- API behavior: `API_CLIENT_GUIDE.md`
- PostgreSQL cutover notes: `POSTGRESQL_CUTOVER.md`
