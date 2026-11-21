-- Database-enforced ledger invariants: balanced entries and period lock.

CREATE FUNCTION journal_lines_check_balance() RETURNS trigger AS $$
DECLARE
  entry_ids text[];
  eid text;
  line_count bigint;
  line_sum numeric;
BEGIN
  IF TG_OP = 'INSERT' THEN
    entry_ids := ARRAY[NEW.journal_entry_id];
  ELSIF TG_OP = 'DELETE' THEN
    entry_ids := ARRAY[OLD.journal_entry_id];
  ELSE
    entry_ids := ARRAY[NEW.journal_entry_id, OLD.journal_entry_id];
  END IF;

  FOREACH eid IN ARRAY entry_ids LOOP
    -- The whole entry may have been deleted in this transaction.
    IF NOT EXISTS (SELECT 1 FROM journal_entries WHERE id = eid) THEN
      CONTINUE;
    END IF;
    SELECT count(*), coalesce(sum(amount_cents), 0) INTO line_count, line_sum
      FROM journal_lines WHERE journal_entry_id = eid;
    IF line_count < 2 THEN
      RAISE EXCEPTION 'journal entry % must have at least two lines', eid
        USING ERRCODE = 'check_violation';
    END IF;
    IF line_sum <> 0 THEN
      RAISE EXCEPTION 'journal entry % does not balance (sum % cents)', eid, line_sum
        USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER journal_lines_balance
  AFTER INSERT OR UPDATE OR DELETE ON journal_lines
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION journal_lines_check_balance();
--> statement-breakpoint
CREATE FUNCTION assert_period_open(p_company_id text, p_entry_date date) RETURNS void AS $$
DECLARE
  closed date;
BEGIN
  IF current_setting('books.bypass_lock', true) = 'on' THEN
    RETURN;
  END IF;
  SELECT close_date INTO closed FROM companies WHERE id = p_company_id;
  IF closed IS NOT NULL AND p_entry_date <= closed THEN
    RAISE EXCEPTION 'closed period: entry dated % is on or before close date %', p_entry_date, closed
      USING ERRCODE = 'check_violation';
  END IF;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE FUNCTION journal_entries_period_lock() RETURNS trigger AS $$
BEGIN
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    PERFORM assert_period_open(NEW.company_id, NEW.entry_date);
  END IF;
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    PERFORM assert_period_open(OLD.company_id, OLD.entry_date);
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER journal_entries_period_lock
  BEFORE INSERT OR UPDATE OR DELETE ON journal_entries
  FOR EACH ROW EXECUTE FUNCTION journal_entries_period_lock();
--> statement-breakpoint
CREATE FUNCTION journal_lines_period_lock() RETURNS trigger AS $$
DECLARE
  entry_company text;
  entry_dt date;
BEGIN
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    SELECT company_id, entry_date INTO entry_company, entry_dt
      FROM journal_entries WHERE id = NEW.journal_entry_id;
    IF FOUND THEN PERFORM assert_period_open(entry_company, entry_dt); END IF;
  END IF;
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    SELECT company_id, entry_date INTO entry_company, entry_dt
      FROM journal_entries WHERE id = OLD.journal_entry_id;
    IF FOUND THEN PERFORM assert_period_open(entry_company, entry_dt); END IF;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER journal_lines_period_lock
  BEFORE INSERT OR UPDATE OR DELETE ON journal_lines
  FOR EACH ROW EXECUTE FUNCTION journal_lines_period_lock();
