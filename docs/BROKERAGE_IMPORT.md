# Brokerage import (Schwab Account Summary PDF)

Phase 5 imports IRA holdings from Charles Schwab **Account Summary** PDF exports placed in the local import directory. There is no Schwab API integration.

## Import directory

Default path:

```text
/home/q/Documents/Data/conviction-engine-v4/imports/
```

Override with `CE_IMPORTS_PATH` (supports `~` expansion).

The importer selects the **newest** supported file in that directory (currently `.pdf` only).

## Supported source format

| Property | Value |
|----------|--------|
| Brokerage | Charles Schwab |
| Export type | Account Summary (web UI print/PDF) |
| File type | PDF (text extracted via `pdftotext -layout`) |
| Account used | Roth Contributory IRA row in the Accounts section |

### Fields available per holding

From the actual export layout:

| Field | Equities | ETFs | Options | SWVXX (cash) |
|-------|----------|------|---------|--------------|
| Symbol / name | Yes | Yes | Yes (OCC-style line) | Yes |
| Description | Yes (company name line) | Yes | — | Yes (fund name line) |
| Quantity | Yes | Yes | Contracts | Shares (decimal) |
| Price (mark) | Yes | Yes | Yes (per contract) | $1.00 |
| Market value | Yes | Yes | Yes | Yes |
| Cost basis | Yes | Yes | Yes | Yes |
| Day change $ / % | Yes | Yes | Yes | Yes (often 0%) |
| Gain / loss $ / % | Yes | Yes | Yes | Yes (0% for SWVXX) |
| % of holdings | Yes | Yes | Yes | Yes |

Not in this export:

- Average **trade** price (cost basis is provided, not per-lot trade history)
- Live quote feed timestamps separate from export snapshot
- Per-account position breakdown beyond the aggregated Positions sections
- Short positions (not present in source)

### Snapshot metadata

The PDF header includes:

```text
Updated: 10:03:47 PM ET, 08/21/2026
```

This becomes `snapshot_updated_at` (stored as ISO UTC). Portfolio **import time** is recorded separately as `imported_at`.

IRA NAV is read from the Roth Contributory IRA **Account Value** column (~$21,875 in the first import).

## Parser pipeline

```text
PDF in imports/
    → pdftotext -layout
    → parse-layout-text.ts (section-aware row parser)
    → validate (non-zero holdings)
    → reconcile vs current portfolio_positions
    → SQLite replace (on success only)
```

Brokerage-specific parsing lives under `importers/schwab/`. Normalized holdings are defined in `importers/schwab/types.ts`.

## Ignored rows

The parser skips:

- Page chrome (charts, disclosures, footer legal text)
- Account summary headings and **Accounts Total**
- Section headers (`Equities`, `ETFs & Closed End Funds`, `Options`, `Cash & Money Market`)
- Column header rows (`Symbol / Name`, `Price Change`, etc.)
- **Section total** rows (`Equities Total`, `Options Total`, …)
- Parenthetical duplicate percentage lines `(0.37%)`
- `Cash & Cash Investments 2` aggregate line (not a position)
- `Ratings`, `Reinvest`, `More`, blank lines

## Option symbol decoding

Schwab PDF lines use a compact symbol form:

```text
MOS 01/21/2028 50.00 CMOS
```

Decoded as:

- Underlying: `MOS`
- Expiration: `2028-01-21`
- Strike: `50`
- Type: Call (`C` prefix before repeated symbol)
- Display: `MOS Jan 2028 $50 Call · 6 contracts`

The raw brokerage symbol string is stored in `brokerage_symbol`. If decoding fails, the raw line is preserved and option-specific fields remain null.

## Normalized position identity

Stable `id` = SHA-256 prefix of `IRA|{brokerage_symbol}`.

- **Asset key** = underlying symbol (e.g. `SOFI` for all SOFI shares and SOFI options)
- **Position** = one brokerage line (e.g. `SOFI 01/21/2028 25.00 CSOFI` vs `SOFI 06/17/2027 25.00 CSOFI`)

## CE metadata (separate from import)

| Table | Purpose |
|-------|---------|
| `asset_metadata` | Thesis, theme label, theme/asset states (per `asset_key`) |
| `position_metadata` | Position state, evidence freshness, conviction flags |

A successful import **replaces** `portfolio_positions` rows but **does not** delete `asset_metadata` or `position_metadata`.

## SQLite tables

| Table | Role |
|-------|------|
| `portfolio_imports` | Import audit log (filename, hash, counts, status, reconciliation JSON) |
| `portfolio_positions` | Current IRA holdings snapshot |
| `asset_metadata` | Per-asset CE fields (thesis survives import) |
| `position_metadata` | Per-position CE fields |

Schema migration: `drizzle/0003_portfolio_import.sql`

## Refresh process

1. Export Account Summary PDF from Schwab.
2. In CE: **IRA → Import latest brokerage export**.
3. Choose the PDF in the native file picker. CE copies it into `CE_IMPORTS_PATH` and runs the existing importer.
4. Or place a PDF in `CE_IMPORTS_PATH` and `POST /api/portfolio/import` with no body (native SQLite mode only).

If the chosen filename already exists in the import directory, CE saves a suffixed copy (`report-1.pdf`) instead of overwriting.

The UI shows `Imported <filename>` on success. Absolute filesystem paths are not shown in the normal UI.

## Reconciliation

Each successful import compares to the previous `portfolio_positions` set:

- **Added** — new stable id
- **Changed** — quantity or market value moved
- **Removed** — id absent from new export
- **Unchanged** — same quantity and market value

Report is stored in `portfolio_imports.reconciliation_json` and shown in the IRA UI.

## Duplicate imports

Same file SHA-256 hash: import is skipped (`skipped: true`, `reason: duplicate_file`). No duplicate history noise.

## Failed imports

Validation or parse failure:

- Records a `failed` row in `portfolio_imports`
- **Does not** delete or replace `portfolio_positions`
- UI shows error; last good portfolio remains

## Portfolio freshness

Based on **import time** (`imported_at`), not live market data:

| Label | Rule |
|-------|------|
| CURRENT | ≤ 24 hours since import |
| AGING | 24–72 hours |
| STALE | > 72 hours |

Marks and values are labeled **Last brokerage snapshot** in Position Detail.

## SWVXX

When SWVXX appears in the export:

- Parsed as `instrument_type = cash`
- Market value and `% of holdings` stored
- IRA and Capital views show **Imported SWVXX allocation**
- Manual SWVXX % in Capital remains the **manual override** (authoritative for floor math)

## API

| Route | Method | Purpose |
|-------|--------|---------|
| `/api/portfolio` | GET | Current portfolio state |
| `/api/portfolio/import` | POST | Import latest file from directory, or upload a PDF (`multipart/form-data` field `file`) then import that saved file |
| `/api/portfolio/assets/{assetKey}` | PATCH | Save thesis / asset assessment |
| `/api/portfolio/positions/{positionId}` | PATCH | Save position assessment |

Requires `CE_PERSISTENCE=sqlite`.

## Limitations

- PDF layout changes from Schwab may break the layout parser
- Requires `pdftotext` on the host (`poppler-utils`)
- Individual brokerage account with $0.08 is not imported (IRA aggregate positions only)
- No Perps ingestion from this file
- No automatic intraday pricing between exports

## Tests

`tests/portfolio-import.test.mts` uses sanitized fixtures:

- `tests/fixtures/schwab-account-summary-sanitized.layout.txt`

`tests/brokerage-upload.test.mts` covers filename sanitization, duplicate suffixing, path traversal, unsupported types, and the upload API.

Tests do not depend on the live file remaining in `CE_IMPORTS_PATH`.
