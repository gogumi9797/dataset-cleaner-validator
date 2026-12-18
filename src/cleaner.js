/**
 * cleaner.js — pure data-cleaning functions, no Apify SDK import.
 * Kept separate from main.js so the logic can be unit-tested without a platform run.
 *
 * Works on the "header row + array of objects" representation produced by parseCsv().
 */

const TRUTHY = new Set(['true', 'yes', 'y', '1', 't', 'si', 'sí', 'o', 'ja']);
const FALSY = new Set(['false', 'no', 'n', '0', 'f', 'nein']);

/** Split a CSV string into rows, honouring quoted fields and escaped quotes. */
export function parseCsv(text, delimiter = ',') {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let i = 0;
  const src = String(text).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  while (i < src.length) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i += 2; continue; }
        inQuotes = false; i += 1; continue;
      }
      field += ch; i += 1; continue;
    }
    if (ch === '"') { inQuotes = true; i += 1; continue; }
    if (ch === delimiter) { row.push(field); field = ''; i += 1; continue; }
    if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; i += 1; continue; }
    field += ch; i += 1;
  }
  if (field.length > 0 || row.length > 0) { row.push(field); rows.push(row); }

  const cleaned = rows.filter((r) => r.some((c) => String(c).trim() !== ''));
  if (cleaned.length === 0) return { headers: [], rows: [] };

  const headers = cleaned[0].map((h) => normalizeHeader(h));
  const out = [];
  for (let r = 1; r < cleaned.length; r += 1) {
    const obj = {};
    for (let c = 0; c < headers.length; c += 1) {
      obj[headers[c]] = cleaned[r][c] === undefined ? '' : cleaned[r][c];
    }
    out.push(obj);
  }
  return { headers, rows: out };
}

/** "  First Name " -> "first_name", "E-mail Address" -> "email_address" */
export function normalizeHeader(raw) {
  const s = String(raw || '')
    .replace(/^\uFEFF/, '')
    .trim()
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .replace(/[\s\-./]+/g, '_')
    .replace(/[^A-Za-z0-9_\u00C0-\uFFFF]/g, '')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .toLowerCase();
  return s || 'column';
}

/** Serialise back to CSV with correct quoting. */
export function toCsv(headers, rows, delimiter = ',') {
  const esc = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    if (!/[",\n\r]/.test(s) && s.trim() === s) return s;
    return `"${s.replace(/"/g, '""')}"`;
  };
  const lines = [headers.map(esc).join(delimiter)];
  for (const row of rows) lines.push(headers.map((h) => esc(row[h])).join(delimiter));
  return lines.join('\n');
}

function isBlank(v) {
  return v === null || v === undefined || String(v).trim() === '';
}

/** Trim, collapse inner whitespace, and strip zero-width characters. */
export function cleanString(v) {
  if (v === null || v === undefined) return '';
  return String(v)
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Clean every row.
 * options: { trim, collapseWhitespace, dropEmptyRows, dedupeBy, dedupeKeep, nullValues, lowerKeys }
 * returns { rows, stats: { inputRows, emptyDropped, duplicatesDropped, cellsTrimmed } }
 */
export function cleanRows(rows, options = {}) {
  const opts = {
    trim: true,
    collapseWhitespace: true,
    dropEmptyRows: true,
    dedupeBy: [],
    dedupeCaseInsensitive: true,
    keep: 'first',
    nullValues: ['', 'n/a', 'na', 'null', 'none', '-', 'nil'],
    ...options,
  };
  const nullSet = new Set(opts.nullValues.map((v) => String(v).toLowerCase()));
  const stats = { inputRows: rows.length, emptyDropped: 0, duplicatesDropped: 0, cellsTrimmed: 0 };
  const prepared = [];

  for (const original of rows) {
    const row = {};
    let allBlank = true;
    for (const [k, raw] of Object.entries(original)) {
      let v = raw;
      if (typeof v === 'string') {
        const before = v;
        if (opts.collapseWhitespace) v = cleanString(v);
        else if (opts.trim) v = v.trim();
        if (v !== before) stats.cellsTrimmed += 1;
      }
      if (isBlank(v) || (typeof v === 'string' && nullSet.has(v.toLowerCase()))) {
        row[k] = '';
      } else {
        row[k] = v;
        allBlank = false;
      }
    }
    if (allBlank && opts.dropEmptyRows) { stats.emptyDropped += 1; continue; }
    prepared.push(row);
  }

  let out = prepared;
  if (Array.isArray(opts.dedupeBy) && opts.dedupeBy.length > 0) {
    const seen = new Map();
    const kept = [];
    for (const row of prepared) {
      const key = opts.dedupeBy
        .map((k) => {
          const v = row[k] === undefined ? '' : String(row[k]);
          return opts.dedupeCaseInsensitive ? v.toLowerCase() : v;
        })
        .join('|');
      if (seen.has(key)) {
        const idx = seen.get(key);
        if (opts.keep === 'last') kept[idx] = row;
        stats.duplicatesDropped += 1;
        continue;
      }
      seen.set(key, kept.length);
      kept.push(row);
    }
    out = kept;
  }

  stats.outputRows = out.length;
  return { rows: out, stats };
}

/** Lower-case, strip mailto:, validate a very conservative email shape. */
export function normalizeEmail(value) {
  const v = cleanString(value).replace(/^mailto:/i, '').toLowerCase();
  if (!v) return { value: '', valid: false };
  const valid = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(v);
  return { value: v, valid };
}

/**
 * Normalise a phone number to digits with an optional leading +.
 * defaultCountry: 'KR' -> adds +82 and converts a leading 0.
 */
export function normalizePhone(value, defaultCountry = '') {
  const raw = cleanString(value);
  if (!raw) return { value: '', valid: false };
  let digits = raw.replace(/[^\d+]/g, '');
  const hadPlus = digits.startsWith('+');
  digits = digits.replace(/\+/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);

  let e164 = digits;
  if (!hadPlus && defaultCountry === 'KR' && digits.startsWith('0')) {
    e164 = `82${digits.slice(1)}`;
  } else if (!hadPlus && defaultCountry === 'US' && digits.length === 10) {
    e164 = `1${digits}`;
  }
  const valid = e164.length >= 8 && e164.length <= 15;
  if (!valid) return { value: raw, valid: false };
  // only claim a country code when we actually have one
  return { value: hadPlus || e164 !== digits ? `+${e164}` : digits, valid };
}

export function normalizeUrl(value) {
  const v = cleanString(value);
  if (!v || /\s/.test(v)) return { value: v, valid: false };
  const withScheme = /^https?:\/\//i.test(v) ? v : `https://${v}`;
  // parsed by hand rather than with URL() so the function behaves the same in any runtime
  const m = /^(https?):\/\/([^/?#]+)([^\s]*)$/i.exec(withScheme);
  if (!m) return { value: v, valid: false };
  const host = m[2].toLowerCase();
  const ok = host.includes('.') && !host.startsWith('.') && !host.endsWith('.');
  if (!ok) return { value: v, valid: false };
  const path = (m[3] || '').replace(/\/+$/, '');
  return { value: `${m[1].toLowerCase()}://${host}${path}`, valid: true };
}

export function normalizeNumber(value) {
  const v = cleanString(value);
  if (!v) return { value: '', valid: false };
  // "1,234.50", "1 234,50", "$1,234"
  let s = v.replace(/[^\d,.\-+]/g, '');
  const hasComma = s.includes(',');
  const hasDot = s.includes('.');
  if (hasComma && hasDot) {
    s = s.lastIndexOf(',') > s.lastIndexOf('.')
      ? s.replace(/\./g, '').replace(',', '.')
      : s.replace(/,/g, '');
  } else if (hasComma) {
    s = /,\d{1,2}$/.test(s) ? s.replace(',', '.') : s.replace(/,/g, '');
  }
  if (s === '' || s === '-' || s === '+') return { value: v, valid: false };
  const n = Number(s);
  return Number.isFinite(n) ? { value: n, valid: true } : { value: v, valid: false };
}

export function normalizeBoolean(value) {
  const v = cleanString(value).toLowerCase();
  if (!v) return { value: '', valid: false };
  if (TRUTHY.has(v)) return { value: true, valid: true };
  if (FALSY.has(v)) return { value: false, valid: true };
  return { value: v, valid: false };
}

export function normalizeDate(value) {
  const v = cleanString(value);
  if (!v) return { value: '', valid: false };
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(v);
  if (iso) {
    const d = new Date(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])));
    if (!Number.isNaN(d.getTime())) return { value: d.toISOString().slice(0, 10), valid: true };
  }
  const dmy = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(v);
  if (dmy) {
    // assume day-first when the first part cannot be a month
    const first = Number(dmy[1]);
    const second = Number(dmy[2]);
    const day = first > 12 ? first : second;
    const month = first > 12 ? second : first;
    const d = new Date(Date.UTC(Number(dmy[3]), month - 1, day));
    if (!Number.isNaN(d.getTime())) return { value: d.toISOString().slice(0, 10), valid: true };
  }
  const parsed = new Date(v);
  if (!Number.isNaN(parsed.getTime())) return { value: parsed.toISOString().slice(0, 10), valid: true };
  return { value: v, valid: false };
}

const NORMALIZERS = {
  email: (v, o) => normalizeEmail(v),
  phone: (v, o) => normalizePhone(v, o.defaultCountry),
  url: (v, o) => normalizeUrl(v),
  number: (v, o) => normalizeNumber(v),
  boolean: (v, o) => normalizeBoolean(v),
  date: (v, o) => normalizeDate(v),
  string: (v, o) => ({ value: cleanString(v), valid: true }),
};

/**
 * Apply type normalisation + validation to the named columns.
 * columns: [{ name, type, required, min, max, pattern }]
 */
export function normalizeColumns(rows, columns = [], options = {}) {
  const problems = [];
  const stats = { cellsNormalized: 0, cellsInvalid: 0, requiredMissing: 0, byColumn: {} };
  const out = [];

  for (let r = 0; r < rows.length; r += 1) {
    const row = { ...rows[r] };
    for (const col of columns) {
      const name = col.name;
      if (!(name in row)) { row[name] = ''; }
      const raw = row[name];
      const type = col.type || 'string';
      const fn = NORMALIZERS[type] || NORMALIZERS.string;
      const res = fn(raw, options);
      const stat = stats.byColumn[name] || { normalized: 0, invalid: 0, missing: 0 };
      if (isBlank(raw) && !col.required) {
        stats.byColumn[name] = stat;
        continue;
      }
      if (!isBlank(raw) && res.value !== raw) { stat.normalized += 1; stats.cellsNormalized += 1; }
      let ok = res.valid;
      if (ok && col.required && isBlank(res.value)) ok = false;
      if (ok && type === 'number' && (col.min !== undefined || col.max !== undefined)) {
        if (col.min !== undefined && res.value < col.min) ok = false;
        if (col.max !== undefined && res.value > col.max) ok = false;
      }
      if (ok && col.pattern) {
        try { ok = new RegExp(col.pattern).test(String(res.value)); } catch (e) { ok = true; }
      }
      if (isBlank(raw) && col.required) {
        ok = false;
        stat.missing += 1;
        stats.requiredMissing += 1;
      }
      row[name] = res.value;
      if (!ok) {
        stat.invalid += 1;
        stats.cellsInvalid += 1;
        problems.push({ row: r + 1, column: name, value: raw, reason: isBlank(raw) ? 'required_but_empty' : 'invalid_' + type });
      }
      stats.byColumn[name] = stat;
    }
    out.push(row);
  }
  return { rows: out, problems, stats };
}

/** Per-column null rate and value shape — what goes into the run summary. */
export function profile(rows, headers) {
  const out = {};
  for (const h of headers) {
    let filled = 0;
    let numeric = 0;
    let distinct = new Set();
    for (const row of rows) {
      const v = row[h];
      if (!isBlank(v)) {
        filled += 1;
        if (typeof v === 'number' || (!Number.isNaN(Number(v)) && String(v).trim() !== '')) numeric += 1;
        if (distinct.size < 500) distinct.add(String(v));
      }
    }
    out[h] = {
      filled,
      empty: rows.length - filled,
      nullRate: rows.length ? Number(((rows.length - filled) / rows.length).toFixed(4)) : 0,
      looksNumeric: filled > 0 && numeric / filled > 0.9,
      distinctSample: distinct.size,
    };
  }
  return out;
}

export const __internal = { isBlank, NORMALIZERS };
