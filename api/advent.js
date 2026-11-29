import anonymize from 'ip-anonymize';
import { send, text } from 'micro';

import { toAdventRow, verifyAdventSignature, verifyTestEventsRequest } from '../lib/advent.js';
import { insertAdventRows, latestTestEvents } from '../lib/datastore/advent.js';

/**
 * POST /r/advent: one Advent Calendar event from the barnebys-3.0 server (never the
 * browser, which can't hold the secret). The body is signed with HMAC-SHA256 of the raw
 * body and the shared `SECRET`, in the `x-ba-signature` header. Answers 204 once stored.
 * Events marked `test` go to the test table.
 */
export function createAdventHandler({ insert, secret }) {
  return async function adventHandler(req, res) {
    const body = await text(req, { limit: '16kb' });
    if (!verifyAdventSignature(secret, body, req.headers['x-ba-signature'])) {
      return send(res, 401, { error: 'Invalid signature' });
    }

    let event;
    try {
      event = JSON.parse(body);
    } catch {
      return send(res, 400, { error: 'Body must be JSON' });
    }

    const { row, test, error } = toAdventRow(event);
    if (error) return send(res, 400, { error });

    if (row.client_ip) {
      try {
        row.client_ip = anonymize(row.client_ip) || null;
      } catch {
        row.client_ip = null;
      }
    }

    try {
      await insert([row], new Date().toISOString(), { test });
    } catch (err) {
      console.error('ERROR [advent_calendar_events]:', err && err.message);
      const insertErrors = err && err.response && err.response.insertErrors;
      if (insertErrors) insertErrors.forEach((e) => console.error(JSON.stringify(e.errors)));
      return send(res, 502, { error: 'Could not store the event' });
    }
    return send(res, 204);
  };
}

/**
 * GET /r/advent/test-events?limit=50: the latest rows of the test table, for barnebys-3.0's
 * debug panel. Signed like the events, over `test-events:<x-ba-timestamp>`. It never reads
 * the real events table.
 */
export function createTestEventsHandler({ read, secret }) {
  return async function testEventsHandler(req, res) {
    if (!verifyTestEventsRequest(secret, req.headers['x-ba-timestamp'], req.headers['x-ba-signature'])) {
      return send(res, 401, { error: 'Invalid signature' });
    }
    const limit = Math.min(Math.max(Number.parseInt(new URL(req.url, 'http://localhost').searchParams.get('limit'), 10) || 50, 1), 200);
    try {
      return send(res, 200, { data: await read(limit) });
    } catch (err) {
      console.error('ERROR [advent_calendar_events_test]:', err && err.message);
      return send(res, 502, { error: 'Could not read the test events' });
    }
  };
}

export const testEventsHandler = createTestEventsHandler({ read: latestTestEvents, secret: process.env.SECRET });

export default createAdventHandler({ insert: insertAdventRows, secret: process.env.SECRET });
