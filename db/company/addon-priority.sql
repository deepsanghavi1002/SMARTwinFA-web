-- Addon "Priority Level": an addon field may be marked "priority level" (Addon Field master), then every value of it
-- carries an optional Priority Level (Addon Sub master) and the entry lists the values by priority level + name.
-- Also moves smart_system.tree_level.field_name from the addon field's name to its DATA NAME (fiel_save: not editable).
-- Safe to run more than once. Run once on every database server (after addon-tree.sql).

-- 1. Company schemas: the flag of the field and the priority of a value.
DO $$
DECLARE
    s text;
BEGIN
    FOR s IN
        SELECT t.table_schema FROM information_schema.tables t
        WHERE t.table_name = 'addon_sub'
          AND EXISTS (SELECT 1 FROM information_schema.tables c WHERE c.table_schema = t.table_schema AND c.table_name = 'addon_fld')
    LOOP
        EXECUTE format('ALTER TABLE %I.addon_fld ADD COLUMN IF NOT EXISTS fiel_priority varchar(1)', s);
        EXECUTE format('ALTER TABLE %I.addon_sub ADD COLUMN IF NOT EXISTS priority_level integer', s);
    END LOOP;
END $$;

-- 2. MASTER_ADDON_FIELD (program 1): "PRIORITY LEVEL REQ" Yes / No, the last column.
DO $$
DECLARE
    cols text;
    sel  text;
    last_no integer;
BEGIN
    IF EXISTS (SELECT 1 FROM smart_setup.program_body WHERE program_top_id = 1 AND field_name = 'FIEL_PRIORITY') THEN RETURN; END IF;
    SELECT string_agg(quote_ident(column_name), ',' ORDER BY ordinal_position),
           string_agg('r.' || quote_ident(column_name), ',' ORDER BY ordinal_position) INTO cols, sel
      FROM information_schema.columns WHERE table_schema = 'smart_setup' AND table_name = 'program_body' AND column_name <> 'program_body_key';
    SELECT max(field_update_order) INTO last_no FROM smart_setup.program_body WHERE program_top_id = 1;
    EXECUTE format('INSERT INTO smart_setup.program_body (%s) SELECT %s FROM smart_setup.program_body t CROSS JOIN LATERAL jsonb_populate_record(NULL::smart_setup.program_body, to_jsonb(t) || $1) r WHERE t.program_top_id = 1 AND t.field_name = ''FIEL_ADDRESS''', cols, sel)
    USING jsonb_build_object('field_unique_name', 'MASTER_ADDON_PRIORITY_REQ', 'field_name', 'FIEL_PRIORITY',
        'field_add_order', last_no + 1, 'field_update_order', last_no + 1,
        'field_restore', '(case when FIEL_PRIORITY=''Y'' then ''Yes'' else ''No'' end) as FIEL_PRIORITY',
        'head_label', 'PRIORITY LEVEL REQ', 'head_grid', 'PRIORITY LEVEL REQ', 'head_report', 'PRIORITY LEVEL REQ', 'head_short', 'PRIORITY LEVEL REQ',
        'field_tooltips', 'Yes: every value of this addon has a Priority Level, and the entry lists the values by it',
        'update_grid_width', 130, 'defa_fixvalue', 'No');
END $$;

-- 3. MASTER_ADDON_SUB (program 2): "PRIORITY LEVEL" before SHORT NAME (whole number, no calculator), shown only for a marked field.
DO $$
DECLARE
    cols text;
    sel  text;
    last_no integer;
    flag_sql text := 'case when upper(coalesce(ADDON.fiel_priority,'''')) = ''Y'' then ''Y'' else ''N'' end';
BEGIN
    IF EXISTS (SELECT 1 FROM smart_setup.program_body WHERE program_top_id = 2 AND field_name = 'PRIORITY_LEVEL') THEN RETURN; END IF;
    SELECT string_agg(quote_ident(column_name), ',' ORDER BY ordinal_position),
           string_agg('r.' || quote_ident(column_name), ',' ORDER BY ordinal_position) INTO cols, sel
      FROM information_schema.columns WHERE table_schema = 'smart_setup' AND table_name = 'program_body' AND column_name <> 'program_body_key';
    UPDATE smart_setup.program_body SET field_add_order = field_add_order + 1 WHERE program_top_id = 2 AND field_add_order >= 7;
    UPDATE smart_setup.program_body SET field_update_order = field_update_order + 1 WHERE program_top_id = 2 AND field_update_order >= 7;
    SELECT max(field_update_order) INTO last_no FROM smart_setup.program_body WHERE program_top_id = 2;

    EXECUTE format('INSERT INTO smart_setup.program_body (%s) SELECT %s FROM smart_setup.program_body t CROSS JOIN LATERAL jsonb_populate_record(NULL::smart_setup.program_body, to_jsonb(t) || $1) r WHERE t.program_top_id = 2 AND t.field_name = ''SHORT_NAME''', cols, sel)
    USING jsonb_build_object('field_unique_name', 'MASTER_SUB_PRIORITY', 'field_name', 'PRIORITY_LEVEL', 'field_add_order', 7, 'field_update_order', 7,
        'field_restore', 'ASUB.PRIORITY_LEVEL', 'head_label', 'PRIORITY LEVEL', 'head_grid', 'PRIORITY LEVEL', 'head_report', 'PRIORITY LEVEL', 'head_short', 'PRIORITY',
        'field_tooltips', 'Priority level: a positive whole number, may be left blank', 'log_short', 'PRIO',
        'field_type', 'I', 'input_type', 'N', 'force_inputtype', 'N', 'number_positiveonly', true, 'decimal_points', 0,
        'field_length', 6, 'field_length_min', 0, 'field_length_max', 0, 'add_grid_align', 'R', 'update_grid_align', 'R', 'update_grid_width', 100,
        'allow_space', false, 'value_compulsory', false, 'visible_against_fld', 'FIEL_PRIORITY', 'hide_for_value', '(=)N');

    EXECUTE format('INSERT INTO smart_setup.program_body (%s) SELECT %s FROM smart_setup.program_body t CROSS JOIN LATERAL jsonb_populate_record(NULL::smart_setup.program_body, to_jsonb(t) || $1) r WHERE t.program_top_id = 2 AND t.field_name = ''FIEL_TREE''', cols, sel)
    USING jsonb_build_object('field_unique_name', 'MASTER_SUB_IS_PRIORITY', 'field_name', 'FIEL_PRIORITY', 'field_add_order', last_no + 2, 'field_update_order', last_no + 2,
        'field_restore', flag_sql || ' as FIEL_PRIORITY', 'head_label', 'PRIORITY FIELD', 'head_grid', 'PRIORITY FIELD', 'head_report', 'PRIORITY FIELD', 'head_short', 'PRIORITY FIELD');

    UPDATE smart_setup.program_top
       SET add_defavalue_query = replace(add_defavalue_query, ' from |sys.db|addon_fld where', ',' || replace(flag_sql, 'ADDON.', '') || ' as fiel_priority from |sys.db|addon_fld where')
     WHERE program_top_key = 2 AND add_defavalue_query NOT ILIKE '%fiel_priority%';
END $$;

-- 4. Tree levels are kept by the addon field's DATA NAME (fiel_save), not its name (the name can be edited, the data name cannot).
DO $$
DECLARE
    s text;
BEGIN
    FOR s IN
        SELECT t.table_schema FROM information_schema.tables t
        WHERE t.table_name = 'addon_fld' AND t.table_schema NOT IN ('smart_setup', 'smart_system', 'information_schema', 'pg_catalog')
    LOOP
        EXECUTE format('UPDATE smart_system.tree_level tl SET field_name = upper(btrim(f.fiel_save)) FROM %I.addon_fld f WHERE upper(btrim(tl.field_name)) = upper(btrim(f.fiel_name)) AND btrim(coalesce(f.fiel_save, '''')) <> '''' AND tl.field_name <> upper(btrim(f.fiel_save))', s);
    END LOOP;
END $$;

UPDATE smart_setup.query_table
   SET query_string = replace(query_string, 'upper(trim(f.fiel_name))=upper(trim(tl.field_name))', 'upper(trim(f.fiel_save))=upper(trim(tl.field_name))')
 WHERE query_prog_id = 'TREE_LEVEL_LIST';

UPDATE smart_setup.program_top
   SET update_where = ' where upper(trim(tl.field_name))=(select upper(trim(fl.fiel_save)) from |sys.db|addon_fld fl where fl.fiel_key=|sys.firstcombovalue|)'
 WHERE program_name = 'MASTER_TREE_LEVEL';

UPDATE smart_setup.program_body
   SET field_save = 'sys.firstcombodataname'
 WHERE program_top_id = (SELECT program_top_key FROM smart_setup.program_top WHERE program_name = 'MASTER_TREE_LEVEL') AND field_name = 'FIELD_NAME';
