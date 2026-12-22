-- Productwise Multi Reports (INVENTORY, last row): one screen, a tab for each of Stock Ledger, Product Summary,
-- Stock Movement, Stock Clearance, Monthly Closing, Functional and Fast / Slow Moving for chosen products or product addon values.
-- The definition is a copy of REPORT_STOCK_SUMMARY's selection screen with the report list of REPORT_MULTI_ACCOUNTWISE.
-- Menu rights are kept under the short name I_MULTI_PRODUCTWISE. Run once on each server's smart_setup; safe to run again.
INSERT INTO smart_setup.menumaster (menuid, parentid, menutext, actioncode, actionmenu, menushortname, menuhide, menuvisible, menuprogname, menuspecial, menudisplay)
SELECT (SELECT max(menuid) + 1 FROM smart_setup.menumaster),
       (SELECT menuid FROM smart_setup.menumaster WHERE menutext = '&INVENTORY' ORDER BY menuid LIMIT 1),
       'Productwise Multi &Reports', 'REPORT', 'REPORT_MULTI_PRODUCTWISE', 'I_MULTI_PRODUCTWISE',
       ' 35, 46, 59, 81, 87,', '', 'Rep_Multi_Productwise', false, false
WHERE NOT EXISTS (SELECT 1 FROM smart_setup.menumaster WHERE actionmenu = 'REPORT_MULTI_PRODUCTWISE');

DO $$
DECLARE
  src int; acc int; dst int; ckey int; oldkey int; cols text; r record;
  rep CONSTANT text := 'REPORT_MULTI_PRODUCTWISE';
BEGIN
  IF EXISTS (SELECT 1 FROM smart_setup.report_properties WHERE report_name = rep) THEN RETURN; END IF;
  SELECT report_key INTO src FROM smart_setup.report_properties WHERE report_name = 'REPORT_STOCK_SUMMARY';
  SELECT report_key INTO acc FROM smart_setup.report_properties WHERE report_name = 'REPORT_MULTI_ACCOUNTWISE';
  IF src IS NULL OR acc IS NULL THEN RAISE EXCEPTION 'REPORT_STOCK_SUMMARY and REPORT_MULTI_ACCOUNTWISE must be in report_properties'; END IF;

  SELECT string_agg(quote_ident(column_name), ',') INTO cols FROM information_schema.columns
   WHERE table_schema = 'smart_setup' AND table_name = 'report_properties' AND column_name <> 'report_key';
  EXECUTE format('INSERT INTO smart_setup.report_properties (%1$s) SELECT %1$s FROM smart_setup.report_properties WHERE report_key = $1 RETURNING report_key', cols) INTO dst USING src;
  UPDATE smart_setup.report_properties SET
    report_name = rep, report_head = 'REPORT : PRODUCTWISE MULTI REPORTS', first_label_caption = 'SELECTION', default_autoselect = true, display_cols_list = 'DISPLAY', key_col_name = 'VALUE', fc_primarykey_fld = 'VALUE',
    first_combo_query = 'select ''Products'' as "DISPLAY",''0'' as "VALUE"'
  WHERE report_key = dst;

  -- The Group list and its helps come from Stock Summary; the Filter list (the report tabs) from the account screen.
  FOR r IN SELECT rep_control_key, rep_properties_id FROM smart_setup.report_control
      WHERE (rep_properties_id = src AND control_name NOT IN ('lbox_Filter', 'lBox_Sorting', 'lBox_Formating')) OR (rep_properties_id = acc AND control_name = 'lbox_Filter') LOOP
    SELECT string_agg(quote_ident(column_name), ',') INTO cols FROM information_schema.columns
     WHERE table_schema = 'smart_setup' AND table_name = 'report_control' AND column_name NOT IN ('rep_control_key', 'rep_properties_id');
    EXECUTE format('INSERT INTO smart_setup.report_control (rep_properties_id,%1$s) SELECT $2,%1$s FROM smart_setup.report_control WHERE rep_control_key = $1 RETURNING rep_control_key', cols) INTO ckey USING r.rep_control_key, dst;
    SELECT string_agg(quote_ident(column_name), ',') INTO cols FROM information_schema.columns
     WHERE table_schema = 'smart_setup' AND table_name = 'report_controlval' AND column_name NOT IN ('rep_controlval_key', 'rep_properties_id', 'rep_control_id');
    EXECUTE format('INSERT INTO smart_setup.report_controlval (rep_properties_id,rep_control_id,%1$s) SELECT $3,$2,%1$s FROM smart_setup.report_controlval WHERE rep_properties_id = $4 AND rep_control_id = $1', cols) USING r.rep_control_key, ckey, dst, r.rep_properties_id;
  END LOOP;
  SELECT string_agg(quote_ident(column_name), ',') INTO cols FROM information_schema.columns
   WHERE table_schema = 'smart_setup' AND table_name = 'report_controlval' AND column_name NOT IN ('rep_controlval_key', 'rep_properties_id');
  EXECUTE format('INSERT INTO smart_setup.report_controlval (rep_properties_id,%1$s) SELECT $1,%1$s FROM smart_setup.report_controlval WHERE rep_properties_id = $2 AND rep_control_id = -1', cols) USING dst, src;

  SELECT rep_control_key INTO ckey FROM smart_setup.report_control WHERE rep_properties_id = dst AND control_name = 'lbox_Filter';
  FOR r IN SELECT rep_controlval_key, control_serial FROM smart_setup.report_controlval WHERE rep_properties_id = dst AND rep_control_id = ckey LOOP
    UPDATE smart_setup.report_controlval SET display_fixvalue = (ARRAY['Stock Ledger','Product Summary','Stock Movement','Stock Clearance','Monthly Closing','Functional','Fast / Slow Moving'])[r.control_serial]
     WHERE rep_controlval_key = r.rep_controlval_key;
  END LOOP;

  -- Report Options: each goes to the tab's option of the same meaning.
  SELECT string_agg(quote_ident(column_name), ',') INTO cols FROM information_schema.columns
   WHERE table_schema = 'smart_setup' AND table_name = 'report_checkbox' AND column_name NOT IN ('checkbox_key', 'rep_properties_id', 'chk_order', 'chk_default_value', 'ticked_for_id', 'unticked_for_id', 'ticked_for_control');
  FOR r IN SELECT * FROM (VALUES ('REPORT_STOCK_SUMMARY', 'CHK_RUNDATE', 1, true), ('REPORT_STOCK', 'CHK_PRNT_ZERO', 2, true),
      ('REPORT_STOCK', 'CHK_NEGATIVE', 3, true), ('REPORT_STOCK_SUMMARY', 'CHK_FACTOR', 4, false), ('REPORT_STOCK_CLEARANCE', 'CHK_AGECOL', 5, true)) AS v(report, chk, ord, ticked) LOOP
    EXECUTE format('INSERT INTO smart_setup.report_checkbox (rep_properties_id,chk_order,chk_default_value,%1$s) SELECT $1,$4,$5,%1$s FROM smart_setup.report_checkbox c WHERE c.rep_properties_id = (SELECT report_key FROM smart_setup.report_properties WHERE report_name = $2) AND c.chk_name = $3 LIMIT 1', cols)
      USING dst, r.report, r.chk, r.ord, r.ticked;
  END LOOP;
END $$;
