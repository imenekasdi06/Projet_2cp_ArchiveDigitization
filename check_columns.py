from sqlalchemy import create_engine, inspect

db_url = 'postgresql+psycopg://postgres:admin@localhost:5432/archive'
engine = create_engine(db_url)

# Check inscription table columns
try:
    insp = inspect(engine)
    columns = [col['name'] for col in insp.get_columns('inscription')]
    print('Inscription table columns:', columns)
    print('\nContains note_de_stage?', 'note_de_stage' in columns)
except Exception as e:
    print('Error:', e)
