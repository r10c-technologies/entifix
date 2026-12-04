# 37. A sheet import is a record, and a row is one unit

- Status: Accepted
- Date: 2026-12-04
- Area: entities
- Read when: a host loads records from a spreadsheet, a third importer is about to copy the header matching, the claimed-row loop or the upload wizard from another, a resubmitted sheet writes a row twice or refuses its own rows as duplicates, or a template downloaded in one locale will not read back in another

## Context

A consumer built two importers one after the other — products from a sheet,
then customers with their credit and what they owed — and the third, a
customer's prices by SKU, was asked for next. The second was written by
copying the first, and the two then held the same machinery twice:

- reading a table: matching each header, folded, against every locale's
  header and the column's own name; refusing an unknown header, a required
  column missing and a sheet with no rows; dropping empty rows while keeping
  the number the sheet showed each at; writing a date cell as its day;
- reading a cell: a day in the order the locale writes one, an amount scaled
  by its currency's minor digits;
- a template written from the same header table, so it reads back;
- the run: refusing a sheet past a row bound whole, then for each row looking
  for what an earlier attempt wrote under the row's claim, checking and
  writing the row as one unit of work claimed by `<import key>:<row>`, and —
  the race one of them measured — looking for the claim once more when the
  row is refused, since another attempt at the same sheet may have written
  the very record the refusal saw;
- the record written once under the import's key, so two attempts report one
  outcome;
- a two-step wizard: the file, read in the browser and never uploaded, and a
  review of what will and will not be imported, ending in one request.

What differed was only the domain: which columns, what a row means, and what
writing it touches.

## Decision

The machinery is entifix's, in four places, each at the tier its
dependencies allow.

- **`@entifix/core` — the sheet.** `SheetLayout` declares the columns, the
  required ones, each locale's headers, the three codes a sheet as a whole is
  refused with, and optionally an _open column_ (a header such as
  `caracteristica:color` that names a key rather than a column).
  `readSheet(layout, table)` answers the rows by column and the sheet's
  problems; `sheetCellText`, `sheetDay` and `currencyDigits` read cells;
  `sheetCsv(layout, locale, rows)` writes a sheet with RFC 4180 quoting — a
  template and a download alike, so either reads back. A short date is read
  in the order the locale formats one, asked of `Intl`, never a list of
  locales.
- **`@entifix/business` — the run.** `runSheetImport` takes the import's key,
  its rows read and unread, a row bound and its failure, `claimed` and
  `importRow`, and answers what was written, every rejection by row number,
  the row count and the status, `completed` or `partial`
  (`SheetImportStatuses`, with tones). A row's refusal is a value
  (`refuseRow(code, column)`) and never ends the run; a failure does, and the
  same key resumes it.
- **`@entifix/mongo/transactions` — the record.** `writeRecordOnce` writes an
  entity once under its id, claimed as `<collection>:<id>`, and answers the
  stored record to an attempt that lost the claim.
- **`@entifix/next-shell` — the wizard.** `SheetImportWizard` is the file
  step, the review and the submit, with an optional choice asked first (how
  to leave what the sheet loads, say). The host gives the layout, how to read
  a file into cells, how to interpret the cells, the payload, the submit and
  where the record lives; any of its copy may be the host's, the rest reads
  `shell:sheetImport`.

The import's **record stays the host's entity.** Its members are the host's
to name and label, and an entity describes itself through decorators on its
own class; a framework base class carrying `@accessor` members would make
every importer's record the same entity in metadata. What the record holds
is a convention the run's result maps onto directly: a file name, when, the
row count, counts by outcome, the rejections, and the status.

Reading a workbook stays the host's too: it is a driver, chosen at
composition, and the wizard takes `readTable(file)`.

## Consequences

- An importer is its layout, its row check, its row's unit of work and its
  record, plus a summary line or two in the review. The header matching, the
  claim loop and its race, the record's write-once and the wizard are
  written once.
- `importRow` answers a refusal _after_ it may have tried to write, and the
  run reads the claim again for every refusal: one read per refused row,
  bought for the race it closes.
- A row's refusal is reported under the code the host gives it. The three
  sheet-level codes are the host's as well, so each importer tells a person
  what its own sheet is missing.

## Considered

- **A base entity for the record.** Rejected above: an entity's metadata is
  its own class's, and two importers' records are two entities.
- **Parsing workbooks in entifix.** Rejected: the wizard would arrive with a
  spreadsheet library attached, the tier contract's own example of a
  dependency a capability must not drag in (ADR 0001).
- **Leaving it in the consumer.** The incubate-then-promote rule promotes on
  a second consumer of one capability; two importers in one consumer and a
  third on its way were the same signal.
