import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';

import micro from 'micro';

import { createAdventHandler, createTestEventsHandler } from '../api/advent.js';
import { signAdventBody, signTestEventsRequest, toAdventRow, verifyTestEventsRequest } from '../lib/advent.js';

const SECRET = 'test-secret';
const base = { year: 2026, market: 'es_ES', currentDay: 2, source: 'newsletter' };

test('page views carry no door; door events need one', () => {
  assert.equal(toAdventRow({ ...base, event: 'page_view' }).row.day, null);
  assert.match(toAdventRow({ ...base, event: 'page_view', day: 1 }).error, /no day/);
  assert.match(toAdventRow({ ...base, event: 'item_view' }).error, /day must be/);
  assert.match(toAdventRow({ ...base, event: 'item_view', day: 25 }).error, /day must be/);
  assert.equal(toAdventRow({ ...base, event: 'item_view', day: 1 }).row.day, 1);
});

test('rejects unknown events, markets, years and CTA types', () => {
  assert.ok(toAdventRow({ ...base, event: 'purchase' }).error);
  assert.ok(toAdventRow({ ...base, event: 'page_view', market: 'spanish' }).error);
  assert.ok(toAdventRow({ ...base, event: 'page_view', year: '2026' }).error);
  assert.ok(toAdventRow({ ...base, event: 'page_view', currentDay: 0 }).error);
  assert.ok(toAdventRow({ ...base, event: 'cta_click', day: 1, ctaType: 'shop' }).error);
  assert.ok(toAdventRow({ ...base, event: 'item_view', day: 1, ctaType: 'store' }).error);
  assert.ok(toAdventRow(null).error);
});

test('maps a click to a row, trimming text and defaulting the source', () => {
  const { row } = toAdventRow({
    ...base, event: 'cta_click', day: 1, ctaType: 'store', source: ' ', brand: ' Pilot Pens ',
    url: 'https://www.barnebys.es/2026-advent-calendar/day1', userAgent: 'UA', clientIP: '203.0.113.9',
  });
  assert.deepEqual(row, {
    event: 'cta_click', year: 2026, current_day: 2, day: 1, brand: 'Pilot Pens', market: 'es_ES',
    source: 'direct', cta_type: 'store', url: 'https://www.barnebys.es/2026-advent-calendar/day1',
    user_agent: 'UA', client_ip: '203.0.113.9',
  });
});

async function serve(insert) {
  const server = micro(createAdventHandler({ insert, secret: SECRET }));
  server.listen(0);
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/r/advent`;
  const post = (body, signature = signAdventBody(SECRET, body)) =>
    fetch(url, { method: 'POST', body, headers: signature ? { 'x-ba-signature': signature } : {} });
  return { post, close: () => server.close() };
}

test('stores a signed event with an anonymised IP', async (t) => {
  const inserted = [];
  const { post, close } = await serve(async (rows, timestamp) => inserted.push({ rows, timestamp }));
  t.after(close);
  const res = await post(JSON.stringify({ ...base, event: 'item_view', day: 1, brand: 'Pilot Pens', clientIP: '203.0.113.9' }));
  assert.equal(res.status, 204);
  assert.equal(inserted.length, 1);
  assert.equal(inserted[0].rows[0].client_ip, '203.0.113.0');
  assert.equal(inserted[0].rows[0].brand, 'Pilot Pens');
  assert.ok(!Number.isNaN(Date.parse(inserted[0].timestamp)));
});

test('refuses unsigned, wrongly signed and invalid events without storing them', async (t) => {
  const inserted = [];
  const { post, close } = await serve(async (rows) => inserted.push(rows));
  t.after(close);
  const body = JSON.stringify({ ...base, event: 'page_view' });
  assert.equal((await post(body, null)).status, 401);
  assert.equal((await post(body, signAdventBody('other-secret', body))).status, 401);
  assert.equal((await post(body, 'zz')).status, 401);
  assert.equal((await post('not json')).status, 400);
  assert.equal((await post(JSON.stringify({ ...base, event: 'nope' }))).status, 400);
  assert.equal(inserted.length, 0);
});

test('answers 502 when BigQuery refuses the row', async (t) => {
  const { post, close } = await serve(async () => { throw Object.assign(new Error('boom'), { response: {} }); });
  t.after(close);
  const res = await post(JSON.stringify({ ...base, event: 'page_view' }));
  assert.equal(res.status, 502);
});

test('test events keep their simulated date and go to the test table', async (t) => {
  const inserted = [];
  const { post, close } = await serve(async (rows, timestamp, options) => inserted.push({ rows, options }));
  t.after(close);
  assert.equal(toAdventRow({ ...base, event: 'page_view', debugDate: '2026-12-05' }).row.debug_date, undefined);
  const res = await post(JSON.stringify({ ...base, event: 'page_view', test: true, debugDate: '2026-12-05' }));
  assert.equal(res.status, 204);
  assert.deepEqual(inserted[0].options, { test: true });
  assert.equal(inserted[0].rows[0].debug_date, '2026-12-05');
  await post(JSON.stringify({ ...base, event: 'page_view' }));
  assert.deepEqual(inserted[1].options, { test: false });
});

test('reading the test table needs a fresh signature', async (t) => {
  const now = Date.now();
  const seconds = Math.floor(now / 1000);
  assert.ok(verifyTestEventsRequest(SECRET, String(seconds), signTestEventsRequest(SECRET, seconds), now));
  assert.ok(!verifyTestEventsRequest(SECRET, String(seconds - 600), signTestEventsRequest(SECRET, seconds - 600), now));
  assert.ok(!verifyTestEventsRequest('other', String(seconds), signTestEventsRequest(SECRET, seconds), now));

  const limits = [];
  const server = micro(createTestEventsHandler({ read: async (limit) => (limits.push(limit), [{ event: 'page_view' }]), secret: SECRET }));
  server.listen(0);
  await once(server, 'listening');
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}/r/advent/test-events`;
  const signed = { 'x-ba-timestamp': String(seconds), 'x-ba-signature': signTestEventsRequest(SECRET, seconds) };
  assert.equal((await fetch(url)).status, 401);
  const res = await fetch(`${url}?limit=5000`, { headers: signed });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { data: [{ event: 'page_view' }] });
  assert.deepEqual(limits, [200]);
});
