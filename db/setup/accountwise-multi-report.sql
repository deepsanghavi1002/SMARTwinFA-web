-- Accountwise Multi Reports: the report definition (a copy of REPORT_LEDGER's selection screen, changed).
-- First combo "Selection: Accounts"; Group = Account / Book / Schedule / each addon field (one only);
-- Filter = the seven reports, each ticked one becomes a tab; Sorting and Format hidden;
-- Report Options keeps only "Run Date Require". Run once per server's smart_setup (it does nothing if the report exists).
DO $$
DECLARE
  src int; dst int; ckey int; cols text; n int := 0;
  rep CONSTANT text := 'REPORT_MULTI_ACCOUNTWISE';
  r record;
BEGIN
  IF EXISTS (SELECT 1 FROM smart_setup.report_properties WHERE report_name = rep) THEN RETURN; END IF;
  SELECT report_key INTO src FROM smart_setup.report_properties WHERE report_name = 'REPORT_LEDGER';
  IF src IS NULL THEN RAISE EXCEPTION 'REPORT_LEDGER is not in report_properties'; END IF;

  SELECT string_agg(quote_ident(column_name), ',') INTO cols FROM information_schema.columns
   WHERE table_schema = 'smart_setup' AND table_name = 'report_properties' AND column_name <> 'report_key';
  EXECUTE format('INSERT INTO smart_setup.report_properties (%1$s) SELECT %1$s FROM smart_setup.report_properties WHERE report_key = $1 RETURNING report_key', cols) INTO dst USING src;
  UPDATE smart_setup.report_properties SET
    report_name = rep, report_head = 'REPORT : ACCOUNTWISE MULTI REPORTS', first_label_caption = 'SELECTION',
    first_combo_query = 'select ''Accounts'' as "DISPLAY",''0'' as "VALUE"'
  WHERE report_key = dst;

  -- Controls and what fills them (report_controlval points at its control's key).
  FOR r IN SELECT rep_control_key FROM smart_setup.report_control WHERE rep_properties_id = src LOOP
    SELECT string_agg(quote_ident(column_name), ',') INTO cols FROM information_schema.columns
     WHERE table_schema = 'smart_setup' AND table_name = 'report_control' AND column_name NOT IN ('rep_control_key', 'rep_properties_id');
    EXECUTE format('INSERT INTO smart_setup.report_control (rep_properties_id,%1$s) SELECT $2,%1$s FROM smart_setup.report_control WHERE rep_control_key = $1 RETURNING rep_control_key', cols) INTO ckey USING r.rep_control_key, dst;
    SELECT string_agg(quote_ident(column_name), ',') INTO cols FROM information_schema.columns
     WHERE table_schema = 'smart_setup' AND table_name = 'report_controlval' AND column_name NOT IN ('rep_controlval_key', 'rep_properties_id', 'rep_control_id');
    EXECUTE format('INSERT INTO smart_setup.report_controlval (rep_properties_id,rep_control_id,%1$s) SELECT $3,$2,%1$s FROM smart_setup.report_controlval WHERE rep_properties_id = $4 AND rep_control_id = $1', cols) USING r.rep_control_key, ckey, dst, src;
  END LOOP;
  -- The first combo's own rows (rep_control_id -1) are not under a control.
  SELECT string_agg(quote_ident(column_name), ',') INTO cols FROM information_schema.columns
   WHERE table_schema = 'smart_setup' AND table_name = 'report_controlval' AND column_name NOT IN ('rep_controlval_key', 'rep_properties_id');
  EXECUTE format('INSERT INTO smart_setup.report_controlval (rep_properties_id,%1$s) SELECT $1,%1$s FROM smart_setup.report_controlval WHERE rep_properties_id = $2 AND rep_control_id = -1', cols) USING dst, src;

  -- Sorting and Format are not wanted; the Filter list is the seven reports.
  UPDATE smart_setup.report_control SET control_visible = false WHERE rep_properties_id = dst AND control_name IN ('lBox_Sorting', 'lBox_Formating');
  SELECT rep_control_key INTO ckey FROM smart_setup.report_control WHERE rep_properties_id = dst AND control_name = 'lbox_Filter';
  UPDATE smart_setup.report_control SET control_multiselect = true WHERE rep_control_key = ckey;
  UPDATE smart_setup.report_controlval SET display_fixvalue = 'Day Book' WHERE rep_properties_id = dst AND rep_control_id = ckey AND control_serial = 1;
  UPDATE smart_setup.report_controlval SET display_fixvalue = 'Register' WHERE rep_properties_id = dst AND rep_control_id = ckey AND control_serial = 2;
  UPDATE smart_setup.report_controlval SET display_fixvalue = 'Ledger' WHERE rep_properties_id = dst AND rep_control_id = ckey AND control_serial = 3;
  SELECT string_agg(quote_ident(column_name), ',') INTO cols FROM information_schema.columns
   WHERE table_schema = 'smart_setup' AND table_name = 'report_controlval' AND column_name NOT IN ('rep_controlval_key', 'control_serial', 'display_fixvalue', 'display_order');
  SELECT count(*) INTO n FROM smart_setup.report_controlval WHERE rep_properties_id = dst AND rep_control_id = ckey;
  WHILE n < 7 LOOP
    n := n + 1;
    EXECUTE format('INSERT INTO smart_setup.report_controlval (%1$s,control_serial,display_fixvalue,display_order) SELECT %1$s,$2,$3,$2 FROM smart_setup.report_controlval WHERE rep_properties_id = $1 AND rep_control_id = $4 AND control_serial = 1', cols)
      USING dst, n, (ARRAY['Day Book','Register','Ledger','Age O/S','O/S Clearance','Book Summary','Monthly Balance'])[n], ckey;
  END LOOP;
  UPDATE smart_setup.report_controlval SET display_order = control_serial WHERE rep_properties_id = dst AND rep_control_id = ckey;

  -- Report Options: only Run Date Require.
  SELECT string_agg(quote_ident(column_name), ',') INTO cols FROM information_schema.columns
   WHERE table_schema = 'smart_setup' AND table_name = 'report_checkbox' AND column_name NOT IN ('checkbox_key', 'rep_properties_id');
  EXECUTE format('INSERT INTO smart_setup.report_checkbox (rep_properties_id,%1$s) SELECT $1,%1$s FROM smart_setup.report_checkbox WHERE rep_properties_id = $2 AND chk_name IN (''CHK_NARRATION'', ''CHK_RUNDATE'')', cols) USING dst, src;
  UPDATE smart_setup.report_checkbox SET chk_default_value = false, ticked_for_id = NULL WHERE rep_properties_id = dst AND chk_name = 'CHK_NARRATION';
END $;
