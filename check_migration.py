from sqlalchemy import create_engine, text, inspect
import os

db_url = 'postgresql+psycopg://postgres:admin@localhost:5432/archive'
engine = create_engine(db_url)

# Check alembic version
with engine.connect() as conn:
    result = conn.execute(text('SELECT version_num FROM alembic_version'))
    versions = [row[0] for row in result]
    print('Alembic versions in DB:', versions)

# Check inscription table columns
insp = inspect(engine)
columns = [col['name'] for col in insp.get_columns('inscription')]
print('\nInscription table columns:', columns)
print('\nContains note_de_stage?', 'note_de_stage' in columns)
