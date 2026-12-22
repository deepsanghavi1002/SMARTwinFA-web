-- Accountwise Multi Reports: add the "Functional" report to the Filter list, after O/S Clearance.
-- Run once per server's smart_setup (it does nothing if the item is already there).
DO $$
DECLARE
  rep int; ckey int; pos int; cols text;
BEGIN
  SELECT report_key INTO rep FROM smart_setup.report_properties WHERE report_name = 'REPORT_MULTI_ACCOUNTWISE';
  IF rep IS NULL THEN RAISE EXCEPTION 'Run accountwise-multi-report.sql first'; END IF;
  SELECT rep_control_key INTO ckey FROM smart_setup.report_control WHERE rep_properties_id = rep AND control_name = 'lbox_Filter';
  IF EXISTS (SELECT 1 FROM smart_setup.report_controlval WHERE rep_properties_id = rep AND rep_control_id = ckey AND display_fixvalue = 'Functional') THEN RETURN; END IF;
  SELECT control_serial INTO pos FROM smart_setup.report_controlval WHERE rep_properties_id = rep AND rep_control_id = ckey AND display_fixvalue = 'O/S Clearance';
  IF pos IS NULL THEN RAISE EXCEPTION 'O/S Clearance is not in the Filter list'; END IF;

  UPDATE smart_setup.report_controlval SET control_serial = control_serial + 1, display_order = display_order + 1
   WHERE rep_properties_id = rep AND rep_control_id = ckey AND control_serial > pos;
  SELECT string_agg(quote_ident(column_name), ',') INTO cols FROM information_schema.columns
   WHERE table_schema = 'smart_setup' AND table_name = 'report_controlval' AND column_name NOT IN ('rep_controlval_key', 'control_serial', 'display_fixvalue', 'display_order');
  EXECUTE format('INSERT INTO smart_setup.report_controlval (%1$s,control_serial,display_fixvalue,display_order) SELECT %1$s,$2,''Functional'',$2 FROM smart_setup.report_controlval WHERE rep_properties_id = $1 AND rep_control_id = $3 AND control_serial = $4', cols)
    USING rep, pos + 1, ckey, pos;
END $$;
