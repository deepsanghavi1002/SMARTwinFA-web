-- Accountwise Multi Reports: one screen, a tab for each of Day Book, Register, Ledger, Age O/S,
-- O/S Clearance, Book Summary and Monthly Balance for chosen parties or addon values.
-- A row at the bottom of ANALYSIS REP. (menumaster parent "&ANALYSIS REP.") that runs the report
-- program under the name REPORT_MULTI_ACCOUNTWISE. Run once on each server's smart_setup.
-- Menu rights are kept under the short name, so a user needs the right A_MULTI_ACCOUNTWISE.
INSERT INTO smart_setup.menumaster (menuid, parentid, menutext, actioncode, actionmenu, menushortname, menuhide, menuvisible, menuprogname, menuspecial, menudisplay)
SELECT (SELECT max(menuid) + 1 FROM smart_setup.menumaster),
       (SELECT menuid FROM smart_setup.menumaster WHERE menutext = '&ANALYSIS REP.' ORDER BY menuid LIMIT 1),
       'Accountwise &Multi Reports', 'REPORT', 'REPORT_MULTI_ACCOUNTWISE', 'A_MULTI_ACCOUNTWISE',
       ' 35, 46, 59, 81, 87,', '', 'Rep_Multi_Accountwise', false, false
WHERE NOT EXISTS (SELECT 1 FROM smart_setup.menumaster WHERE actionmenu = 'REPORT_MULTI_ACCOUNTWISE');
