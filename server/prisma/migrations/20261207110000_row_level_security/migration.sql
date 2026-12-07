-- Hosted Postgres such as Supabase also serves the tables over a public HTTP API. Turning on row level
-- security with no policies closes that door. The app is unaffected: it connects as the tables' owner.
-- A migration that creates a new table must enable this for it too.
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = current_schema() LOOP
    EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', current_schema(), t.tablename);
  END LOOP;
END $$;
