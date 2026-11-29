import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Advent Calendar events (barnebys-3.0, ADV-10). One row per event in the dedicated
 * `advent_calendar_events` table, kept apart from the generic click/impression tables.
 *
 * - page_view: a calendar page load; credited in the report to every door open that day.
 * - item_view: a door's popup opened.
 * - cta_click: the popup's auction/store button clicked.
 */
export const ADVENT_TABLE = 'advent_calendar_events';

export const ADVENT_SCHEMA = [
  'timestamp:datetime',
  'event:string',
  'year:integer',
  'current_day:integer',
  'day:integer',
  'brand:string',
  'market:string',
  'source:string',
  'cta_type:string',
  'url:string',
  'user_agent:string',
  'client_ip:string',
].join(', ');

const EVENTS = ['page_view', 'item_view', 'cta_click'];
const CTA_TYPES = ['auction', 'store'];

/** HMAC-SHA256 of the raw body with the shared secret, hex. */
export function signAdventBody(secret, body) {
  return createHmac('sha256', secret).update(body).digest('hex');
}

export function verifyAdventSignature(secret, body, signature) {
  if (!secret || typeof signature !== 'string') return false;
  const expected = Buffer.from(signAdventBody(secret, body), 'hex');
  const given = Buffer.from(signature, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

const isDay = (value) => Number.isInteger(value) && value >= 1 && value <= 24;
const text = (value, max) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null);

/**
 * Check one event and turn it into a table row (without the timestamp).
 * Returns `{ row }` or `{ error }`.
 */
export function toAdventRow(event) {
  if (!event || typeof event !== 'object') return { error: 'body must be an object' };
  const { event: name, year, currentDay = null, day = null, ctaType = null } = event;

  if (!EVENTS.includes(name)) return { error: `event must be one of ${EVENTS.join(', ')}` };
  if (!Number.isInteger(year) || year < 2024 || year > 2100) return { error: 'year must be a year' };
  if (typeof event.market !== 'string' || !/^[a-z]{2}_[A-Z]{2}$/.test(event.market)) {
    return { error: 'market must look like en_US' };
  }
  if (currentDay !== null && !isDay(currentDay)) return { error: 'currentDay must be 1-24 or null' };
  if (name === 'page_view' ? day !== null : !isDay(day)) {
    return { error: name === 'page_view' ? 'page_view has no day' : 'day must be 1-24' };
  }
  if (ctaType !== null && (name !== 'cta_click' || !CTA_TYPES.includes(ctaType))) {
    return { error: 'ctaType must be auction or store, on cta_click only' };
  }

  return {
    row: {
      event: name,
      year,
      current_day: currentDay,
      day,
      brand: text(event.brand, 200),
      market: event.market,
      source: text(event.source, 100) || 'direct',
      cta_type: ctaType,
      url: text(event.url, 2000),
      user_agent: text(event.userAgent, 500),
      client_ip: text(event.clientIP, 64),
    },
  };
}
