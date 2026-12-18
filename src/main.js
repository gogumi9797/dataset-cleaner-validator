/**
 * main.js — Dataset Cleaner & Validator actor entry point.
 *
 * Reads a CSV the customer supplies (a URL, a key-value store record, or pasted text),
 * cleans it, validates the columns they named, and writes:
 *   1. the cleaned rows to the default dataset
 *   2. invalid rows to a named dataset ("errors")
 *   3. a summary JSON to the key-value store under SUMMARY
 *
 * It never crawls or scrapes a third-party site: the input is data the customer owns
 * or is allowed to use.
 */
import { Actor } from 'apify';
import { parseCsv, toCsv, cleanRows, normalizeColumns, profile } from './cleaner.js';

const MAX_ROWS = 500000;

await Actor.init();

const input = (await Actor.getInput()) ?? {};
const {
  inputSource = 'url',
  inputUrl = '',
  inputKey = 'INPUT',
  rawCsv = '',
  delimiter = ',',
  columns = [],
  clean = {},
  limits = {},
} = input;

const maxRows = Math.min(Number(limits.maxRows) || MAX_ROWS, MAX_ROWS);
const log = Actor.log;

/** Load the CSV text from the chosen source. */
async function loadText() {
  if (inputSource === 'raw') {
    if (!rawCsv || rawCsv.length < 2) throw new Error('rawCsv is empty — paste the CSV text or switch the source.');
    return rawCsv;
  }
  if (inputSource === 'keyValueStore') {
    const store = await Actor.openKeyValueStore(input.storeId || undefined);
    const record = await store.getValue(inputKey);
    if (record === null || record === undefined) throw new Error(`No record "${inputKey}" in the key-value store.`);
    if (typeof record === 'string') return record;
    if (typeof record.text === 'string') return record.text;
    if (Array.isArray(record) && record.length && typeof record[0] === 'object') {
      const headers = Object.keys(record[0]);
      return toCsv(headers, record, delimiter);
    }
    throw new Error('The record is not CSV text and not a JSON array of objects.');
  }
  if (!inputUrl) throw new Error('inputUrl is required when inputSource is "url".');
  const res = await fetch(inputUrl, { headers: { accept: 'text/csv,text/plain,*/*' } });
  if (!res.ok) throw new Error(`Could not download the CSV (HTTP ${res.status}). Check that the link is public.`);
  const text = await res.text();
  if (text.length > 60 * 1024 * 1024) throw new Error('The file is larger than 60 MB — split it before running.');
  return text;
}

try {
  const text = await loadText();
  const parsed = parseCsv(text, delimiter);

  if (parsed.headers.length === 0) throw new Error('No header row found. The first line must contain column names.');
  if (parsed.rows.length > maxRows) {
    throw new Error(`The file has ${parsed.rows.length} data rows; this run is limited to ${maxRows}.`);
  }
  log.info(`Parsed ${parsed.rows.length} rows, ${parsed.headers.length} columns.`);

  // 1. clean
  const cleaned = cleanRows(parsed.rows, clean);

  // 2. normalise + validate the columns the customer named
  const known = new Set(parsed.headers);
  const unknown = columns.filter((c) => c && c.name && !known.has(c.name)).map((c) => c.name);
  if (unknown.length) log.warning(`Columns named in the input but not found in the file: ${unknown.join(', ')}`);

  const normalized = normalizeColumns(cleaned.rows, columns, {
    defaultCountry: clean.defaultCountry || '',
  });

  // 3. write
  const errorRows = new Set(normalized.problems.map((p) => p.row));
  const goodRows = [];
  const badRows = [];
  normalized.rows.forEach((row, i) => {
    if (errorRows.has(i + 1)) badRows.push({ __row: i + 1, ...row });
    else goodRows.push(row);
  });

  await Actor.pushData(goodRows);
  if (badRows.length) {
    const errorDataset = await Actor.openDataset('errors');
    await errorDataset.pushData(badRows.map((r) => ({ ...r, __problems: normalized.problems.filter((p) => p.row === r.__row) })));
  }

  const summary = {
    runAt: new Date().toISOString(),
    input: { source: inputSource, url: inputSource === 'url' ? inputUrl : undefined },
    rows: {
      parsed: parsed.rows.length,
      afterCleaning: cleaned.rows.length,
      valid: goodRows.length,
      invalid: badRows.length,
      emptyDropped: cleaned.stats.emptyDropped,
      duplicatesDropped: cleaned.stats.duplicatesDropped,
    },
    cells: {
      trimmed: cleaned.stats.cellsTrimmed,
      normalized: normalized.stats.cellsNormalized,
      invalid: normalized.stats.cellsInvalid,
      requiredMissing: normalized.stats.requiredMissing,
    },
    columns: profile(goodRows, parsed.headers),
    problemsByColumn: normalized.stats.byColumn,
    firstProblems: normalized.problems.slice(0, 25),
    unknownColumns: unknown,
  };

  await Actor.setValue('SUMMARY', summary);
  log.info(`Done. ${goodRows.length} valid rows, ${badRows.length} rows with problems.`);
  await Actor.exit();
} catch (error) {
  log.error(error.message || String(error));
  await Actor.setValue('SUMMARY', { error: error.message || String(error), runAt: new Date().toISOString() });
  await Actor.fail(error.message || 'The run failed.');
}
