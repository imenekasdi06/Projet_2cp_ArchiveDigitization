from sqlalchemy import create_engine, text

db_url = 'postgresql+psycopg://postgres:admin@localhost:5432/archive'
engine = create_engine(db_url)

# Check inscription table schema directly
with engine.connect() as conn:
    result = conn.execute(text("""
        SELECT column_name, data_type 
        FROM information_schema.columns 
        WHERE table_name='inscription' 
        ORDER BY ordinal_position
    """))
    print('Columns in inscription table:')
    for row in result:
        print(f'  {row[0]}: {row[1]}')
