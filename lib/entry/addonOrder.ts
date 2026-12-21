/**
 * Order of the values of an addon field in the entry: a field marked "priority level" (addon_fld.fiel_priority = 'Y') lists its
 * values by Priority Level (addon_sub.priority_level, blank last) and then by name; any other field by name only.
 */
export const addonValueOrder = (fieldKey: number, alias = "") =>
  `order by (case when exists (select 1 from |sys.db|addon_fld pf where pf.fiel_key = ${Math.trunc(fieldKey)} and pf.fiel_priority = 'Y') then coalesce(${alias}priority_level, 2147483647) else 0 end), ${alias}sub_name`;
