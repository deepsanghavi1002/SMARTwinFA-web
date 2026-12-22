-- Productwise Multi Reports: the Stock Ledger tab's report options (factor, description, days, HSN code,
-- purchase / sale value). Run once per server's smart_setup, after productwise-multi.sql; safe to run again.
DO $$
DECLARE
  multi int; stock int; added int; cols text; r record;
BEGIN
  SELECT report_key INTO multi FROM smart_setup.report_properties WHERE report_name = 'REPORT_MULTI_PRODUCTWISE';
  SELECT report_key INTO stock FROM smart_setup.report_properties WHERE report_name = 'REPORT_STOCK';
  IF multi IS NULL OR stock IS NULL THEN RAISE EXCEPTION 'Run productwise-multi.sql first'; END IF;
  SELECT string_agg(quote_ident(column_name), ',') INTO cols FROM information_schema.columns
   WHERE table_schema = 'smart_setup' AND table_name = 'report_checkbox' AND column_name <> 'checkbox_key';
  -- name in the multi report, the Stock report's option it is copied from, its order there, caption ("- report" fills the In Report column).
  FOR r IN SELECT * FROM (VALUES
      ('CHK_FACTOR', 'CHK_FACTOR', 'Print Factor Column', 6),
      ('CHK_PRODDESC', 'CHK_PRODDESC', 'Description Col. Required', 7),
      ('CHK_DAYSCOL', 'CHK_AGECOL', 'Print Days Column', 8),
      ('CHK_HSNCODE', 'CHK_HSNCODE', 'HSN Code Col. Required', 9),
      ('CHK_SALEPURCHVAL', 'CHK_SALEPURCHVAL', 'Purchase Sale Value Col. Required', 10)) AS v(name, source, caption, ord) LOOP
    IF NOT EXISTS (SELECT 1 FROM smart_setup.report_checkbox WHERE rep_properties_id = multi AND chk_name = r.name) THEN
      -- Copy the Stock report's row (the first in its own order: two options share the name CHK_AGECOL), then point it at the multi report.
      EXECUTE format('INSERT INTO smart_setup.report_checkbox (%1$s) SELECT %1$s FROM smart_setup.report_checkbox WHERE rep_properties_id = $1 AND chk_name = $2 ORDER BY chk_order LIMIT 1 RETURNING checkbox_key', cols) INTO added USING stock, r.source;
      UPDATE smart_setup.report_checkbox SET rep_properties_id = multi, chk_name = r.name, chk_order = r.ord, chk_default_value = false,
             chk_sysvalue = NULL, chk_tickcolvisible = NULL, ticked_for_id = NULL, unticked_for_id = NULL, ticked_for_control = NULL
       WHERE checkbox_key = added;
    END IF;
    UPDATE smart_setup.report_checkbox SET chk_caption = r.caption || ' - Stock Ledger' || (CASE WHEN r.name = 'CHK_FACTOR' THEN ', Product Summary' ELSE '' END) WHERE rep_properties_id = multi AND chk_name = r.name;
  END LOOP;
END $$;
