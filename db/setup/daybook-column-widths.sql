-- Day Book (REPORT_DAYBOOK) column widths, kept in smart_setup.report_outputcol (not in the program):
-- CHQ. NO. 90, PARTICULARS 300, DEPOSIT / RECEIPT and WITHDRAWAL / PAYMENT 100, CLOSING BAL. 105,
-- BOOK 200 (the all-books column), SELECTED AREA(S) 120.
-- The run-time table names its columns DEPOSIT and WITHDRAWAL (the desktop's RECEIPT / PAYMENT rows do not match them),
-- so those, MULTI_BOOK and SELECTED_AREA(S) get rows of their own. These rows only carry the width and caption: they are inactive (no select expression, no subtotal), so the report's SQL does not change. Run once per server's smart_setup; safe to run again.
DO $$
DECLARE
  k int; cols text; r record;
BEGIN
  SELECT report_key INTO k FROM smart_setup.report_properties WHERE report_name = 'REPORT_DAYBOOK';
  UPDATE smart_setup.report_outputcol SET outputcol_width = 90  WHERE rep_properties_id = k AND outputcol_name = 'CHQ_NUMBER';
  UPDATE smart_setup.report_outputcol SET outputcol_width = 300 WHERE rep_properties_id = k AND outputcol_name = 'PARTICULARS';
  UPDATE smart_setup.report_outputcol SET outputcol_width = 105 WHERE rep_properties_id = k AND outputcol_name = 'CLOSING_BAL';
  UPDATE smart_setup.report_outputcol SET outputcol_width = 100 WHERE rep_properties_id = k AND outputcol_name IN ('RECEIPT', 'PAYMENT');

  SELECT string_agg(quote_ident(column_name), ',') INTO cols FROM information_schema.columns
   WHERE table_schema = 'smart_setup' AND table_name = 'report_outputcol'
     AND column_name NOT IN ('report_output_key', 'outputcol_name', 'outputcol_caption', 'outputcol_fieldname');
  FOR r IN SELECT * FROM (VALUES
      ('RECEIPT', 'DEPOSIT', 'DEPOSIT', 100), ('PAYMENT', 'WITHDRAWAL', 'WITHDRAWAL', 100),
      ('PARTICULARS', 'MULTI_BOOK', 'BOOK', 200), ('PARTICULARS', 'SELECTED_AREA(S)', 'SELECTED AREA(S)', 120)
    ) AS v(copy_of, fieldname, caption, width) LOOP
    IF NOT EXISTS (SELECT 1 FROM smart_setup.report_outputcol WHERE rep_properties_id = k AND outputcol_fieldname = r.fieldname) THEN
      EXECUTE format('INSERT INTO smart_setup.report_outputcol (outputcol_name, outputcol_caption, outputcol_fieldname, %1$s) SELECT $2, $3, $2, %1$s FROM smart_setup.report_outputcol WHERE rep_properties_id = $1 AND outputcol_name = $4', cols)
        USING k, r.fieldname, r.caption, r.copy_of;
    END IF;
    UPDATE smart_setup.report_outputcol SET outputcol_width = r.width, outputcol_caption = r.caption, outputcol_active = false, outputcol_subtotal = false, outputcol_finaltotal = false,
      outputcol_restoreas = NULL, outputcol_narration = NULL WHERE rep_properties_id = k AND outputcol_fieldname = r.fieldname;
  END LOOP;
END $$;
