import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseCsv, toCsv, normalizeHeader, cleanRows, normalizeColumns,
  normalizeEmail, normalizePhone, normalizeNumber, normalizeDate, normalizeBoolean, normalizeUrl, profile,
} from '../src/cleaner.js';

test('parses quoted fields, embedded commas and escaped quotes', () => {
  const csv = 'Name,Note\n"Lee, Seunghyun","He said ""hello"" once"\nAna,plain\n';
  const { headers, rows } = parseCsv(csv);
  assert.deepEqual(headers, ['name', 'note']);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].name, 'Lee, Seunghyun');
  assert.equal(rows[0].note, 'He said "hello" once');
});

test('handles BOM, CRLF and trailing blank lines', () => {
  const csv = '\uFEFFid,email\r\n1,a@b.co\r\n\r\n2,c@d.co\r\n';
  const { headers, rows } = parseCsv(csv);
  assert.deepEqual(headers, ['id', 'email']);
  assert.equal(rows.length, 2);
});

test('normalises headers', () => {
  assert.equal(normalizeHeader('  First Name '), 'first_name');
  assert.equal(normalizeHeader('E-mail Address'), 'e_mail_address');
  assert.equal(normalizeHeader('Order ID'), 'order_id');
});

test('round-trips through toCsv', () => {
  const headers = ['name', 'note'];
  const rows = [{ name: 'Lee, S', note: 'a "quoted" word' }];
  const out = toCsv(headers, rows);
  assert.equal(parseCsv(out).rows[0].note, 'a "quoted" word');
});

test('drops empty rows and null-lookalikes', () => {
  const rows = [
    { a: ' 1 ', b: 'N/A' },
    { a: '   ', b: '' },
    { a: '2', b: 'x' },
  ];
  const { rows: out, stats } = cleanRows(rows);
  assert.equal(stats.emptyDropped, 1);
  assert.equal(out.length, 2);
  assert.equal(out[0].a, '1');
  assert.equal(out[0].b, '');
});

test('dedupes case-insensitively and keeps the last when asked', () => {
  const rows = [
    { email: 'A@x.com', v: '1' },
    { email: 'a@x.com', v: '2' },
  ];
  const first = cleanRows(rows, { dedupeBy: ['email'] });
  assert.equal(first.rows.length, 1);
  assert.equal(first.rows[0].v, '1');
  const last = cleanRows(rows, { dedupeBy: ['email'], keep: 'last' });
  assert.equal(last.rows[0].v, '2');
});

test('email normalisation', () => {
  assert.deepEqual(normalizeEmail(' MailTo:Ana.Lee@Example.COM '), { value: 'ana.lee@example.com', valid: true });
  assert.equal(normalizeEmail('ana.lee(at)example.com').valid, false);
  assert.equal(normalizeEmail('no-at-sign').valid, false);
});

test('phone normalisation with a default country', () => {
  assert.equal(normalizePhone('010-1234-5678', 'KR').value, '+821012345678');
  assert.equal(normalizePhone('+82 10 1234 5678').value, '+821012345678');
  assert.equal(normalizePhone('(415) 555-0100', 'US').value, '+14155550100');
  assert.equal(normalizePhone('123').valid, false);
  assert.equal(normalizePhone('010-1234-5678').value, '01012345678');
});

test('numbers in several formats', () => {
  assert.equal(normalizeNumber('1,234.50').value, 1234.5);
  assert.equal(normalizeNumber('1 234,50').value, 1234.5);
  assert.equal(normalizeNumber('$49').value, 49);
  assert.equal(normalizeNumber('-3.2').value, -3.2);
  assert.equal(normalizeNumber('abc').valid, false);
});

test('dates to ISO with day-first fallback', () => {
  assert.equal(normalizeDate('2026-11-04').value, '2026-11-04');
  assert.equal(normalizeDate('04/11/2026').value, '2026-11-04');
  assert.equal(normalizeDate('25/12/2026').value, '2026-12-25');
  assert.equal(normalizeDate('not a date').valid, false);
});

test('booleans', () => {
  assert.equal(normalizeBoolean('YES').value, true);
  assert.equal(normalizeBoolean('0').value, false);
  assert.equal(normalizeBoolean('maybe').valid, false);
});

test('url normalisation', () => {
  assert.equal(normalizeUrl('example.com/path').value, 'https://example.com/path');
  assert.equal(normalizeUrl('garbage').valid, false);
});

test('validation collects per-cell problems with row numbers', () => {
  const rows = [
    { email: 'a@b.co', order_total: '10' },
    { email: 'bad', order_total: '10' },
    { email: '', order_total: '999' },
  ];
  const { rows: out, problems, stats } = normalizeColumns(rows, [
    { name: 'email', type: 'email', required: true },
    { name: 'order_total', type: 'number', max: 500 },
  ]);
  assert.equal(out.length, 3);
  assert.equal(problems.length, 3);
  assert.equal(stats.requiredMissing, 1);
  const reasons = problems.map((p) => p.reason).sort();
  assert.deepEqual(reasons, ['invalid_email', 'invalid_number', 'required_but_empty']);
});

test('profile reports null rate per column', () => {
  const rows = [{ a: '1', b: '' }, { a: '2', b: 'x' }];
  const p = profile(rows, ['a', 'b']);
  assert.equal(p.a.nullRate, 0);
  assert.equal(p.b.nullRate, 0.5);
  assert.equal(p.a.looksNumeric, true);
});
