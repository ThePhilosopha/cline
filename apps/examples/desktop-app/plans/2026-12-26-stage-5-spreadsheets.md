# Stage 5: spreadsheets and data analysis (option B)

Agreed 26 December 2026.

## What the person gets
- Exact totals, averages, medians, counts, lowest, highest, filtering and grouping. The assistant never adds up in its head.
- A check for formula errors, numbers stored as text and typed numbers in a column of formulas.
- Bar, line and pie charts in the conversation.
- Excel (.xlsx, .xlsm) and CSV files open inside Nimble beside the chat, one tab per sheet.
- Today: add a spreadsheet, press Analyse, ask. The file is kept in a project and opened.

## Not included
Changing or saving a spreadsheet. Old .xls and Apple Numbers. New third-party software.

## Approaches considered
- A: calculations and charts only. The person opens the file elsewhere.
- B (chosen): A plus a read-only view.
- C: B plus editing Excel. Much larger, risks formatting and formulas.

## How
- `readWorkbook` in `@cline/core` reads cells, formulas and errors. The text reader uses it too.
- `sidecar/sheets/` holds CSV reading, calculations and checks, and the tools `analyse_spreadsheet` and `check_spreadsheet`. Both only read, so they run without asking.
- `open_sheet` feeds `components/documents/sheet-panel.tsx`.
- Charts use the Mermaid drawing already in the app.
- Every answer names the rows used. Total rows are left out of sums and named.

## Done when
A real assistant gives the right figures for a test sheet, draws a chart, and the sheet shows beside the chat.
