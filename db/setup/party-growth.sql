-- Party Growth Reports (ANALYSIS REP., below Accountwise Multi Reports): one screen, a tab for each of Business Value,
-- Profitability, Payment Behaviour and Party Scorecard (lib/report/partyGrowth.ts).
-- The definition is a copy of REPORT_MULTI_ACCOUNTWISE's selection screen; run accountwise-multi-report.sql first.
-- Menu rights are kept under the short name A_PARTYGROWTH. Run once on each server's smart_setup; safe to run again.
INSERT INTO smart_setup.menumaster (menuid, parentid, menutext, actioncode, actionmenu, menushortname, menuhide, menuvisible, menuprogname, menuspecial, menudisplay)
SELECT (SELECT max(menuid) + 1 FROM smart_setup.menumaster), m.parentid, 'Party &Growth Reports', 'REPORT', 'REPORT_MULTI_PARTYGROWTH', 'A_PARTYGROWTH',
       m.menuhide, '', 'Rep_Multi_PartyGrowth', false, false
FROM smart_setup.menumaster m WHERE m.actionmenu = 'REPORT_MULTI_ACCOUNTWISE'
  AND NOT EXISTS (SELECT 1 FROM smart_setup.menumaster WHERE actionmenu = 'REPORT_MULTI_PARTYGROWTH');

DO $$
DECLARE
  src int; dst int; ckey int; cols text; r record;
  rep CONSTANT text := 'REPORT_MULTI_PARTYGROWTH';
BEGIN
  IF EXISTS (SELECT 1 FROM smart_setup.report_properties WHERE report_name = rep) THEN RETURN; END IF;
  SELECT report_key INTO src FROM smart_setup.report_properties WHERE report_name = 'REPORT_MULTI_ACCOUNTWISE';
  IF src IS NULL THEN RAISE EXCEPTION 'REPORT_MULTI_ACCOUNTWISE must be in report_properties'; END IF;

  SELECT string_agg(quote_ident(column_name), ',') INTO cols FROM information_schema.columns
   WHERE table_schema = 'smart_setup' AND table_name = 'report_properties' AND column_name <> 'report_key';
  EXECUTE format('INSERT INTO smart_setup.report_properties (%1$s) SELECT %1$s FROM smart_setup.report_properties WHERE report_key = $1 RETURNING report_key', cols) INTO dst USING src;
  UPDATE smart_setup.report_properties SET report_name = rep, report_head = 'REPORT : PARTY GROWTH REPORTS' WHERE report_key = dst;

  FOR r IN SELECT rep_control_key FROM smart_setup.report_control WHERE rep_properties_id = src LOOP
    SELECT string_agg(quote_ident(column_name), ',') INTO cols FROM information_schema.columns
     WHERE table_schema = 'smart_setup' AND table_name = 'report_control' AND column_name NOT IN ('rep_control_key', 'rep_properties_id');
    EXECUTE format('INSERT INTO smart_setup.report_control (rep_properties_id,%1$s) SELECT $2,%1$s FROM smart_setup.report_control WHERE rep_control_key = $1 RETURNING rep_control_key', cols) INTO ckey USING r.rep_control_key, dst;
    SELECT string_agg(quote_ident(column_name), ',') INTO cols FROM information_schema.columns
     WHERE table_schema = 'smart_setup' AND table_name = 'report_controlval' AND column_name NOT IN ('rep_controlval_key', 'rep_properties_id', 'rep_control_id');
    EXECUTE format('INSERT INTO smart_setup.report_controlval (rep_properties_id,rep_control_id,%1$s) SELECT $3,$2,%1$s FROM smart_setup.report_controlval WHERE rep_properties_id = $4 AND rep_control_id = $1', cols) USING r.rep_control_key, ckey, dst, src;
  END LOOP;
  SELECT string_agg(quote_ident(column_name), ',') INTO cols FROM information_schema.columns
   WHERE table_schema = 'smart_setup' AND table_name = 'report_controlval' AND column_name NOT IN ('rep_controlval_key', 'rep_properties_id');
  EXECUTE format('INSERT INTO smart_setup.report_controlval (rep_properties_id,%1$s) SELECT $1,%1$s FROM smart_setup.report_controlval WHERE rep_properties_id = $2 AND rep_control_id = -1', cols) USING dst, src;

  -- The Filter list is the report tabs: four.
  SELECT rep_control_key INTO ckey FROM smart_setup.report_control WHERE rep_properties_id = dst AND control_name = 'lbox_Filter';
  DELETE FROM smart_setup.report_controlval WHERE rep_properties_id = dst AND rep_control_id = ckey AND control_serial > 4;
  UPDATE smart_setup.report_controlval SET display_fixvalue = (ARRAY['Business Value','Profitability','Payment Behaviour','Party Scorecard'])[control_serial]
   WHERE rep_properties_id = dst AND rep_control_id = ckey;

  -- Report Options: Run Date, and the costing rule of Profitability and the Scorecard.
  SELECT string_agg(quote_ident(column_name), ',') INTO cols FROM information_schema.columns
   WHERE table_schema = 'smart_setup' AND table_name = 'report_checkbox' AND column_name NOT IN ('checkbox_key', 'rep_properties_id', 'chk_name', 'chk_caption', 'chk_order', 'chk_default_value');
  EXECUTE format('INSERT INTO smart_setup.report_checkbox (rep_properties_id,chk_name,chk_caption,chk_order,chk_default_value,%1$s) SELECT $1,x.name,x.caption,x.ord,x.ticked,%1$s FROM smart_setup.report_checkbox c, (VALUES (''CHK_RUNDATE'',''Run Date Require - All'',1,true),(''CHK_LASTRATE'',''Cost At Last Purchase Rate (else Average) - Profitability, Scorecard'',2,false)) AS x(name,caption,ord,ticked) WHERE c.rep_properties_id = $2 AND c.chk_name = ''CHK_RUNDATE''', cols)
    USING dst, src;
END $$;
