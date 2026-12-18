# Dataset Cleaner & Validator

**Clean, normalise, de-duplicate and validate a CSV you already have — then get a row-by-row report of what was wrong with it.**

Most data problems are not scraping problems. They are a column of email addresses with three different spellings of "n/a", phone numbers in five formats, a duplicate block from a merged export, and 400 rows where the postal code landed in the city column. This actor fixes that layer, and tells you exactly what it changed.

It does **not** crawl or scrape any website. The input is data you own or are licensed to use — a marketplace export, a CRM dump, a form response sheet, a client's file.

---

## What it does

1. **Parses** a CSV (quoted fields, escaped quotes, BOM, CRLF, custom delimiters).
2. **Cleans** — trims, collapses inner whitespace, strips zero-width characters, turns six spellings of "null" into one empty value, drops fully empty rows.
3. **De-duplicates** on the columns you choose, keeping the first or the last occurrence.
4. **Normalises** the types you name: `email`, `phone` (E.164 with an optional default country), `url`, `number` (handles `1,234.50` and `1 234,50`), `boolean`, `date` (ISO output).
5. **Validates** — required fields, numeric ranges, regex patterns.
6. **Reports** — valid rows to the dataset, problem rows to a separate `errors` dataset with the reason per cell, and a `SUMMARY` record with per-column null rates and problem counts.

## Why people run it

- An export that "looks fine" until you try to import it somewhere else.
- A client sends last month's customer list and you need it consistent before it goes into a CRM.
- A form has been collecting phone numbers in eleven formats for two years.
- You bought a dataset and want to know, before paying for enrichment, how many rows are actually usable.

## Input

| Field | What it is |
|---|---|
| `inputSource` | `url`, `keyValueStore` or `raw` (pasted text) |
| `inputUrl` / `inputKey` / `rawCsv` | the source itself |
| `delimiter` | `,` by default; `;` and tab supported |
| `clean` | trim / collapse whitespace / drop empty rows / dedupe keys / null values |
| `columns` | per-column rules: `name`, `type`, `required`, `min`, `max`, `pattern` |
| `limits.maxRows` | safety cap, default 100,000 |

### Example input

```json
{
  "inputSource": "url",
  "inputUrl": "https://example.com/leads.csv",
  "clean": {
    "trim": true,
    "collapseWhitespace": true,
    "dropEmptyRows": true,
    "dedupeBy": ["email"],
    "keep": "first"
  },
  "columns": [
    { "name": "email", "type": "email", "required": true },
    { "name": "phone", "type": "phone" },
    { "name": "order_total", "type": "number", "min": 0 },
    { "name": "signup_date", "type": "date" }
  ]
}
```

## Output

**Dataset** — one row per valid record, with columns normalised and cleaned.

```json
{
  "email": "ana.lee@example.com",
  "phone": "+821012345678",
  "order_total": 49.9,
  "signup_date": "2026-11-04"
}
```

**Named dataset `errors`** — one row per record that failed, with `__row` (1-based source line) and `__problems`:

```json
{
  "__row": 14,
  "email": "ana.lee(at)example.com",
  "phone": "+821012345678",
  "__problems": [
    { "row": 14, "column": "email", "value": "ana.lee(at)example.com", "reason": "invalid_email" }
  ]
}
```

**Key-value store `SUMMARY`** — the part that makes the run auditable:

```json
{
  "rows": { "parsed": 5120, "afterCleaning": 4987, "valid": 4901, "invalid": 86,
            "emptyDropped": 21, "duplicatesDropped": 112 },
  "cells": { "trimmed": 3180, "normalized": 2904, "invalid": 92 },
  "columns": { "email": { "filled": 4901, "empty": 0, "nullRate": 0, "looksNumeric": false } },
  "problemsByColumn": { "email": { "invalid": 74, "missing": 12 } }
}
```

(Indicative — `cells.normalized` holds a count, not a word.)

## Pricing

Pay per event: **$1.00 per 1,000 valid rows** ($0.001 per row written to the default dataset). A 5,000-row list costs about $5 to clean and takes under a minute; the same work at a freelancer's hourly rate is a $40–80 job. Rows that fail validation go to the `errors` dataset and are not charged. A start event costs $0.00005 (one event per GB of memory, at least one per run), and platform usage costs are included in the price.

## Limits, stated plainly

- CSV only. Excel `.xlsx` files must be saved as CSV first (the actor says so rather than failing silently).
- 60 MB and 500,000 rows per run; larger files should be split.
- Date parsing is heuristic for ambiguous `03/04/2026` — day-first when the first part is above 12. Check the `SUMMARY` before trusting it.
- Phone normalisation adds a country code only when you set `clean.defaultCountry` (`KR`, `US`, or leave empty to keep digits as given).
- No fuzzy matching: "Jon" and "Jonathan" are not duplicates. De-duplication is exact on the chosen columns.

## Notes on data

The actor stores nothing between runs beyond the run's own dataset and key-value store, which live in the caller's Apify account. Input URLs must be publicly reachable; the actor does not authenticate to private systems and never posts data anywhere.

## License

MIT. Issues and feature requests: open an issue in the actor's repository.
