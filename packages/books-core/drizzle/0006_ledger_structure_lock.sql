-- A ledger's reporting structure (type, sub_type, side, parent, cash-flow flag, purpose) decides where its
-- figures land in reports, so it is frozen once the ledger, or any ledger nested under it, carries lines
-- on an entry dated on or before the company's close date. Names and sort codes stay editable.
CREATE FUNCTION ledgers_structure_lock() RETURNS trigger AS $$
DECLARE
  closed date;
BEGIN
  IF current_setting('books.bypass_lock', true) = 'on' THEN
    RETURN NEW;
  END IF;
  IF NEW.company_id IS NOT DISTINCT FROM OLD.company_id
    AND NEW.type IS NOT DISTINCT FROM OLD.type
    AND NEW.sub_type IS NOT DISTINCT FROM OLD.sub_type
    AND NEW.normal_side IS NOT DISTINCT FROM OLD.normal_side
    AND NEW.parent_id IS NOT DISTINCT FROM OLD.parent_id
    AND NEW.report_cash_flow IS NOT DISTINCT FROM OLD.report_cash_flow
    AND NEW.required_purpose IS NOT DISTINCT FROM OLD.required_purpose THEN
    RETURN NEW;
  END IF;
  SELECT close_date INTO closed FROM companies WHERE id = OLD.company_id;
  IF closed IS NULL THEN
    RETURN NEW;
  END IF;
  -- UNION (not UNION ALL) stops the walk on a parent cycle.
  IF EXISTS (
    WITH RECURSIVE subtree(id) AS (
      SELECT OLD.id
      UNION
      SELECT l.id FROM ledgers l JOIN subtree s ON l.parent_id = s.id
    )
    SELECT 1 FROM journal_lines jl
      JOIN journal_entries je ON je.id = jl.journal_entry_id
      WHERE jl.ledger_id IN (SELECT id FROM subtree) AND je.entry_date <= closed
  ) THEN
    RAISE EXCEPTION 'closed period: ledger % (%) has lines on or before close date %; its type, sub type, side, parent, cash-flow flag and purpose are locked',
      OLD.name, OLD.sort_code, closed
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER ledgers_structure_lock
  BEFORE UPDATE ON ledgers
  FOR EACH ROW EXECUTE FUNCTION ledgers_structure_lock();
