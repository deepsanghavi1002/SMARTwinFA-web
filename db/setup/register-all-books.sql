-- Register: "Show Default Slabs" ticked by default (REPORT_REGISTER, CHK_SODSL).
-- Accountwise Multi Reports: Report Options gets "Cheque No. Require" (Day Book tab) and "Show Default Slabs" (Register tab),
-- both ticked by default, copied from the Day Book / Register definitions. Run once per server's smart_setup; safe to run again.
DO $$
DECLARE multi int; day int; reg int; cols text;
BEGIN
  SELECT report_key INTO multi FROM smart_setup.report_properties WHERE report_name = 'REPORT_MULTI_ACCOUNTWISE';
  SELECT report_key INTO day FROM smart_setup.report_properties WHERE report_name = 'REPORT_DAYBOOK';
  SELECT report_key INTO reg FROM smart_setup.report_properties WHERE report_name = 'REPORT_REGISTER';
  UPDATE smart_setup.report_checkbox SET chk_default_value = true WHERE rep_properties_id = reg AND chk_name = 'CHK_SODSL';
  IF multi IS NULL THEN RETURN; END IF;
  SELECT string_agg(quote_ident(column_name), ',') INTO cols FROM information_schema.columns
   WHERE table_schema = 'smart_setup' AND table_name = 'report_checkbox' AND column_name NOT IN ('checkbox_key', 'rep_properties_id');
  IF NOT EXISTS (SELECT 1 FROM smart_setup.report_checkbox WHERE rep_properties_id = multi AND chk_name = 'CHK_CHQREQ') THEN
    EXECUTE format('INSERT INTO smart_setup.report_checkbox (rep_properties_id,%1$s) SELECT $1,%1$s FROM smart_setup.report_checkbox WHERE rep_properties_id = $2 AND chk_name = ''CHK_CHQREQ''', cols) USING multi, day;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM smart_setup.report_checkbox WHERE rep_properties_id = multi AND chk_name = 'CHK_SODSL') THEN
    EXECUTE format('INSERT INTO smart_setup.report_checkbox (rep_properties_id,%1$s) SELECT $1,%1$s FROM smart_setup.report_checkbox WHERE rep_properties_id = $2 AND chk_name = ''CHK_SODSL''', cols) USING multi, reg;
  END IF;
  UPDATE smart_setup.report_checkbox SET chk_default_value = true, chk_visible = true, chk_enable = true WHERE rep_properties_id = multi AND chk_name IN ('CHK_CHQREQ', 'CHK_SODSL');
  UPDATE smart_setup.report_checkbox SET chk_order = CASE chk_name WHEN 'CHK_NARRATION' THEN 1 WHEN 'CHK_CHQREQ' THEN 2 WHEN 'CHK_RUNDATE' THEN 3 WHEN 'CHK_SODSL' THEN 4 END
   WHERE rep_properties_id = multi AND chk_name IN ('CHK_NARRATION', 'CHK_CHQREQ', 'CHK_RUNDATE', 'CHK_SODSL');
END $$;

-- Register ALL BOOKS: the Book column's width (a row that only carries it; inactive, so the report's SQL is unchanged).
DO $$
DECLARE reg int; cols text;
BEGIN
  SELECT report_key INTO reg FROM smart_setup.report_properties WHERE report_name = 'REPORT_REGISTER';
  IF EXISTS (SELECT 1 FROM smart_setup.report_outputcol WHERE rep_properties_id = reg AND outputcol_fieldname = 'MULTI_BOOK') THEN RETURN; END IF;
  SELECT string_agg(quote_ident(column_name), ',') INTO cols FROM information_schema.columns
   WHERE table_schema = 'smart_setup' AND table_name = 'report_outputcol'
     AND column_name NOT IN ('report_output_key', 'outputcol_name', 'outputcol_caption', 'outputcol_fieldname');
  EXECUTE format('INSERT INTO smart_setup.report_outputcol (outputcol_name, outputcol_caption, outputcol_fieldname, %1$s) SELECT ''MULTI_BOOK'', ''BOOK'', ''MULTI_BOOK'', %1$s FROM smart_setup.report_outputcol WHERE rep_properties_id = $1 AND outputcol_name = ''NAME''', cols) USING reg;
  UPDATE smart_setup.report_outputcol SET outputcol_width = 180, outputcol_active = false, outputcol_subtotal = false, outputcol_finaltotal = false, outputcol_restoreas = NULL, outputcol_narration = NULL
   WHERE rep_properties_id = reg AND outputcol_fieldname = 'MULTI_BOOK';
END $$;

-- Register: the Amount column is 110 wide (Gross Tot and Net Amount, run-time columns, are 110 in the program; Rounding 60).
UPDATE smart_setup.report_outputcol SET outputcol_width = 110
 WHERE rep_properties_id = (SELECT report_key FROM smart_setup.report_properties WHERE report_name = 'REPORT_REGISTER') AND outputcol_name = 'amount';
