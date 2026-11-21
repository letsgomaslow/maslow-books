-- An entry inserted with no lines never fires the journal_lines trigger, so
-- run the same line-count/balance check from journal_entries at commit.
CREATE FUNCTION journal_entries_check_lines() RETURNS trigger AS $$
DECLARE
  line_count bigint;
  line_sum numeric;
BEGIN
  -- The entry may have been deleted again in the same transaction.
  IF NOT EXISTS (SELECT 1 FROM journal_entries WHERE id = NEW.id) THEN
    RETURN NULL;
  END IF;
  SELECT count(*), coalesce(sum(amount_cents), 0) INTO line_count, line_sum
    FROM journal_lines WHERE journal_entry_id = NEW.id;
  IF line_count < 2 THEN
    RAISE EXCEPTION 'journal entry % must have at least two lines', NEW.id
      USING ERRCODE = 'check_violation';
  END IF;
  IF line_sum <> 0 THEN
    RAISE EXCEPTION 'journal entry % does not balance (sum % cents)', NEW.id, line_sum
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER journal_entries_min_lines
  AFTER INSERT ON journal_entries
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION journal_entries_check_lines();
