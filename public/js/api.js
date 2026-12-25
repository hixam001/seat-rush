/** API client and the plain-words message for every error code. */

export const MESSAGES = Object.freeze({
  VALIDATION_ERROR: 'Some of the details are not valid.',
  UNAUTHENTICATED: 'Your session ended. Sign in again.',
  FORBIDDEN: 'You do not have access to this.',
  NOT_FOUND: 'We could not find that.',
  SEAT_UNAVAILABLE: 'Those seats are no longer available. Choose different seats.',
  EVENT_NOT_ON_SALE: 'This event is not on sale.',
  HOLD_EXPIRED: 'Your hold expired. Choose your seats again.',
  INVALID_STATE: 'This booking has already changed. Reload to see its current status.',
  ALREADY_REVIEWED: 'You have already reviewed this event.',
  EMAIL_TAKEN: 'An account with this email already exists.',
  RETRY_LATER: 'The system is busy. Try again in a moment.',
  DB_UNAVAILABLE: 'The database is unavailable. Try again shortly.',
  INTERNAL: 'Something went wrong on our side. Try again.',
  NETWORK: 'Cannot reach SeatRush. Check your connection and try again.',
});

export class ClientError extends Error {
  constructor(code, status, detail) {
    const base = MESSAGES[code] || MESSAGES.INTERNAL;
    super(code === 'VALIDATION_ERROR' && detail ? `${base} ${detail}` : base);
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}

const KEY = 'seatrush.session';

export const session = {
  get() {
    try { return JSON.parse(sessionStorage.getItem(KEY)); } catch { return null; }
  },
  set(value) { sessionStorage.setItem(KEY, JSON.stringify(value)); },
  clear() { sessionStorage.removeItem(KEY); },
};

/**
 * Call the API. `token` overrides the signed-in token (null sends none).
 * In demo mode `onTrace(id)` receives the id of this request's database trace.
 * Resolves with the JSON body (null for 204); rejects with a ClientError.
 */
export async function request(method, path, { body, query, token, onTrace } = {}) {
  const current = session.get();
  const bearer = token === undefined ? current && current.token : token;
  const headers = { accept: 'application/json' };
  if (bearer) headers.authorization = `Bearer ${bearer}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const search = new URLSearchParams(
    Object.entries(query || {}).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  ).toString();

  let res;
  let data = null;
  try {
    res = await fetch(`/api/v1${path}${search ? `?${search}` : ''}`, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    });
    const traceId = res.headers.get('x-demo-trace');
    if (traceId) {
      onTrace?.(traceId);
      globalThis.dispatchEvent?.(new CustomEvent('seatrush:trace', { detail: traceId }));
    }
    const text = await res.text();
    data = text ? JSON.parse(text) : null;
  } catch {
    throw new ClientError(res ? 'INTERNAL' : 'NETWORK', res ? res.status : 0);
  }
  if (res.ok) return data;
  const error = (data && data.error) || {};
  const failure = new ClientError(error.code || 'INTERNAL', res.status, error.message);
  // A token the server no longer accepts: drop it and tell the app.
  if (failure.code === 'UNAUTHENTICATED' && bearer && current && bearer === current.token) {
    session.clear();
    globalThis.dispatchEvent(new Event('seatrush:signed-out'));
  }
  throw failure;
}
