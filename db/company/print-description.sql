-- Invoice entry, product grid: "Bill Description" column (cell prn_desc) before the Description column, shown only when the company's
-- setup.prn_para holds PRN_DESC,. The cell is a text box with a list (Typing / blank / every product description); what is chosen or
-- typed is saved in prod_ledger il_prodcd and il_billdesc. Safe to run more than once; run once on every database server.
DO $$
DECLARE
    cols text;
    sel  text;
BEGIN
    IF EXISTS (SELECT 1 FROM smart_setup.entry_grid_body WHERE entry_control_id = 10 AND entry_properties_id = 1 AND btrim(field_name) = 'prn_desc') THEN RETURN; END IF;
    SELECT string_agg(quote_ident(column_name), ',' ORDER BY ordinal_position),
           string_agg('r.' || quote_ident(column_name), ',' ORDER BY ordinal_position) INTO cols, sel
      FROM information_schema.columns WHERE table_schema = 'smart_setup' AND table_name = 'entry_grid_body' AND column_name <> 'entry_grid_body_key';
    UPDATE smart_setup.entry_grid_body SET field_add_order = field_add_order + 1
     WHERE entry_control_id = 10 AND entry_properties_id = 1 AND field_add_order >= 19;
    UPDATE smart_setup.entry_grid_body SET field_update_order = field_update_order + 1
     WHERE entry_control_id = 10 AND entry_properties_id = 1 AND field_update_order >= 19;
    EXECUTE format('INSERT INTO smart_setup.entry_grid_body (%s) SELECT %s FROM smart_setup.entry_grid_body t CROSS JOIN LATERAL jsonb_populate_record(NULL::smart_setup.entry_grid_body, to_jsonb(t) || $1) r WHERE t.entry_control_id = 10 AND t.entry_properties_id = 1 AND btrim(t.field_name) = ''il_leveldesc''', cols, sel)
    USING jsonb_build_object('field_unique_name', 'INPUT_PRN_DESC', 'field_name', 'prn_desc', 'field_add_order', 19, 'field_update_order', 19,
        'head_label', 'Bill Description', 'head_grid', 'Bill Description', 'head_report', 'Bill Description', 'head_short', 'Bill Description',
        'update_grid_width', 230, 'update_grid_editable', true, 'update_grid_visible', true, 'add_grid_visible', true, 'field_type', 'T', 'database_name', 'prod_ledger');
END $$;

-- prod_ledger.print_desc char(10): how Bill Description (il_prodcd) was filled: 'type' = typed, 'blank' = left blank,
-- otherwise the key of the product whose description was chosen. Null when the company has no PRN_DESC, (the column is not shown).
DO $$
DECLARE
    s text;
BEGIN
    FOR s IN
        SELECT t.table_schema FROM information_schema.tables t
        WHERE t.table_name = 'prod_ledger' AND t.table_schema NOT IN ('smart_setup', 'smart_system', 'information_schema', 'pg_catalog')
    LOOP
        EXECUTE format('ALTER TABLE %I.prod_ledger ADD COLUMN IF NOT EXISTS print_desc varchar(10)', s);
    END LOOP;
END $$;
