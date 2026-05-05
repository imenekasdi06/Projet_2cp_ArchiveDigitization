from sqlalchemy import create_engine, text

db_url = 'postgresql+psycopg://postgres:admin@localhost:5432/archive'
engine = create_engine(db_url)

# Manually add the column
with engine.connect() as conn:
    try:
        conn.execute(text('ALTER TABLE inscription ADD COLUMN note_de_stage FLOAT'))
        conn.commit()
        print("✓ Successfully added note_de_stage column to inscription table")
    except Exception as e:
        print(f"Error: {e}")
        conn.rollback()

# Verify it was added
with engine.connect() as conn:
    result = conn.execute(text("""
        SELECT column_name 
        FROM information_schema.columns 
        WHERE table_name='inscription' AND column_name='note_de_stage'
    """))
    if result.fetchone():
        print("✓ Verified: note_de_stage column now exists")
    else:
        print("✗ Column still doesn't exist")
