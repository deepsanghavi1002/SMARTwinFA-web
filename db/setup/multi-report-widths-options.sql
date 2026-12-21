-- Accountwise Multi Reports and the reports behind its tabs: column widths and report options, kept in smart_setup (not in the program).
-- Widths are stored; the web grid draws 1.2 x the stored width (30 at least), so the on-screen width is in the comments.
-- Run once per server's smart_setup; safe to run again (it sets values and adds a row only when it is missing).
-- Rows are found by report_name and chk_name / outputcol_fieldname, never by key (keys differ per server).
DO $$
DECLARE
  age int; clr int; multi int; cols text; r record; template record;
BEGIN
  SELECT report_key INTO age   FROM smart_setup.report_properties WHERE BTRIM(report_name) = 'REPORT_OUTSTANDING_AGEWISE';
  SELECT report_key INTO clr   FROM smart_setup.report_properties WHERE BTRIM(report_name) = 'REPORT_OUTSTANDING_CLEARANCE';
  SELECT report_key INTO multi FROM smart_setup.report_properties WHERE BTRIM(report_name) = 'REPORT_MULTI_ACCOUNTWISE';

  -- ---- Outstanding Ageing (also the Age O/S tab): on-screen 55 document / 50 chln no / 80 dates / 110 amounts / 100 days / 60 co / 48 days ----
  -- Document stays 75 stored: the program widens it to fit "* Subtotal For : party" (lib/report/output.ts), so the setup width is only its floor.
  UPDATE smart_setup.report_outputcol SET outputcol_width = 75 WHERE rep_properties_id = age AND lower(outputcol_fieldname) = 'full_docno';
  UPDATE smart_setup.report_outputcol SET outputcol_width = 42 WHERE rep_properties_id = age AND lower(outputcol_fieldname) = 'doc_no1';                                            -- 50
  UPDATE smart_setup.report_outputcol SET outputcol_width = 67 WHERE rep_properties_id = age AND lower(outputcol_fieldname) IN ('selected_date', 'chln_date', 'due_date');           -- 80
  UPDATE smart_setup.report_outputcol SET outputcol_width = 92 WHERE rep_properties_id = age AND lower(outputcol_fieldname) IN ('pending', 'invoice_amt', 'clear_amount', 'total_above_90', 'month_total'); -- 110
  UPDATE smart_setup.report_outputcol SET outputcol_width = 83 WHERE rep_properties_id = age AND lower(outputcol_fieldname) IN ('days_0_30', 'days_31_60', 'days_61_90', 'days_91_180', 'days_181_above'); -- 100
  UPDATE smart_setup.report_outputcol SET outputcol_width = 50 WHERE rep_properties_id = age AND lower(outputcol_fieldname) = 'co_short';                                           -- 60
  UPDATE smart_setup.report_outputcol SET outputcol_width = 40 WHERE rep_properties_id = age AND lower(outputcol_fieldname) IN ('cdays', 'days');                                    -- 48
  UPDATE smart_setup.report_outputcol SET outputcol_width = 37 WHERE rep_properties_id = age AND lower(outputcol_fieldname) IN ('grn_no', 'po_no');                                  -- 44 (half of 74)

  -- ---- Outstanding Clearance (also the O/S Clearance tab): document 55, cheque no 120, RDays as wide as Days (PB and PO are in code: 30) ----
  UPDATE smart_setup.report_outputcol SET outputcol_width = 46  WHERE rep_properties_id = clr AND lower(outputcol_fieldname) = 'out_fulldocno';                                      -- 55
  UPDATE smart_setup.report_outputcol SET outputcol_width = 100 WHERE rep_properties_id = clr AND lower(outputcol_fieldname) = 'cheque_no';                                          -- 120
  UPDATE smart_setup.report_outputcol SET outputcol_width = (SELECT outputcol_width FROM smart_setup.report_outputcol WHERE rep_properties_id = clr AND lower(outputcol_fieldname) = 'days')
   WHERE rep_properties_id = clr AND lower(outputcol_fieldname) = 'rdays';

  SELECT string_agg(quote_ident(column_name), ',') INTO cols FROM information_schema.columns
   WHERE table_schema = 'smart_setup' AND table_name = 'report_checkbox' AND column_name <> 'checkbox_key';

  -- ---- Outstanding Clearance: a Cheque No. Require option of its own (unticked, the Cheque No column goes) ----
  IF NOT EXISTS (SELECT 1 FROM smart_setup.report_checkbox WHERE rep_properties_id = clr AND chk_name = 'CHK_CHQREQ') THEN
    EXECUTE format('INSERT INTO smart_setup.report_checkbox (%1$s) SELECT %1$s FROM smart_setup.report_checkbox WHERE rep_properties_id = $1 AND chk_name = ''CHK_ENTCDAY''', cols) USING clr;
    UPDATE smart_setup.report_checkbox SET chk_name = 'CHK_CHQREQ' , chk_order = (SELECT max(chk_order) + 1 FROM smart_setup.report_checkbox WHERE rep_properties_id = clr),
           chk_caption = 'Cheque No. Require', chk_default_value = true, chk_tickcolvisible = 'cheque_no'
     WHERE checkbox_key = (SELECT max(checkbox_key) FROM smart_setup.report_checkbox WHERE rep_properties_id = clr AND chk_name = 'CHK_ENTCDAY');
  END IF;

  -- ---- Accountwise Multi Reports: the Report Options grid. A caption reads "Option - Reports"; what follows " - " shows in the In Report column. ----
  UPDATE smart_setup.report_checkbox SET chk_caption = 'Run Date Require - All'                              WHERE rep_properties_id = multi AND chk_name = 'CHK_RUNDATE';
  UPDATE smart_setup.report_checkbox SET chk_caption = 'Show Narration - Day Book, Register, Ledger'         WHERE rep_properties_id = multi AND chk_name = 'CHK_NARRATION';
  UPDATE smart_setup.report_checkbox SET chk_caption = 'Cheque No. Require - Day Book, Ledger, O/s Clearance' WHERE rep_properties_id = multi AND chk_name = 'CHK_CHQREQ';
  UPDATE smart_setup.report_checkbox SET chk_caption = 'Show Default Slabs - Register'                       WHERE rep_properties_id = multi AND chk_name = 'CHK_SODSL';
  -- The six Age / Clearance options (names as in those reports, so a tick reaches the tab); each row is a copy of Show Narration with its own name, order, caption and default.
  FOR r IN SELECT * FROM (VALUES
      ('CHK_AGECOL',       5,  'Print Ageing Column - Age O/s',                          true),
      ('CHK_AD2PRN',       6,  'Advance To Print - Age O/s',                             true),
      ('CHK_PRINTDUEDATE', 7,  'Print Due Date - Age O/s',                               false),
      ('CHK_ONACCSTL',     8,  'Only On Account Detail Required - Age O/s',             false),
      ('CHK_ACCSTL',       9,  'On Account To Settle - Age O/s, O/s Clearance',         true),
      ('CHK_ENTCDAY',      10, 'Entry Level Credit Days Required - Age O/s, O/s Clearance', true)
    ) AS v(name, ord, caption, def) LOOP
    IF NOT EXISTS (SELECT 1 FROM smart_setup.report_checkbox WHERE rep_properties_id = multi AND chk_name = r.name) THEN
      EXECUTE format('INSERT INTO smart_setup.report_checkbox (%1$s) SELECT %1$s FROM smart_setup.report_checkbox WHERE rep_properties_id = $1 AND chk_name = ''CHK_NARRATION''', cols) USING multi;
      UPDATE smart_setup.report_checkbox SET chk_name = r.name, chk_order = r.ord, chk_caption = r.caption, chk_default_value = r.def
       WHERE checkbox_key = (SELECT max(checkbox_key) FROM smart_setup.report_checkbox WHERE rep_properties_id = multi AND chk_name = 'CHK_NARRATION');
    END IF;
  END LOOP;
END $$;
