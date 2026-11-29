import anonymize from 'ip-anonymize';
import { send, text } from 'micro';

import { toAdventRow, verifyAdventSignature } from '../lib/advent.js';
import { insertAdventRows } from '../lib/datastore/advent.js';

/**
 * POST /r/advent: one Advent Calendar event from the barnebys-3.0 server (never the
 * browser, which can't hold the secret). The body is signed with HMAC-SHA256 of the raw
 * body and the shared `SECRET`, in the `x-ba-signature` header. Answers 204 once stored.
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

    const { row, error } = toAdventRow(event);
    if (error) return send(res, 400, { error });

    if (row.client_ip) {
      try {
        row.client_ip = anonymize(row.client_ip) || null;
      } catch {
        row.client_ip = null;
      }
    }

    try {
      await insert([row], new Date().toISOString());
    } catch (err) {
      console.error('ERROR [advent_calendar_events]:', err && err.message);
      const insertErrors = err && err.response && err.response.insertErrors;
      if (insertErrors) insertErrors.forEach((e) => console.error(JSON.stringify(e.errors)));
      return send(res, 502, { error: 'Could not store the event' });
    }
    return send(res, 204);
  };
}

export default createAdventHandler({ insert: insertAdventRows, secret: process.env.SECRET });
