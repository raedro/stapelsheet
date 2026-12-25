// Licence keys are checked with Lemon Squeezy's public licence endpoints.
// Only the key and a random computer label are sent; never invoice data.
import { CONFIG } from './config.js';

const API = 'https://api.lemonsqueezy.com/v1/licenses/';
const STORE = 'stapelsheet-licence';
const RECHECK_MS = 14 * 86_400_000;

const read = () => { try { return JSON.parse(localStorage.getItem(STORE)); } catch { return null; } };
const write = (v) => { try { v ? localStorage.setItem(STORE, JSON.stringify(v)) : localStorage.removeItem(STORE); } catch { /* private mode: lasts for this visit */ } };
let current = read();

export const isLicensed = () => Boolean(current?.key);

async function call(action, fields) {
  const res = await fetch(API + action, { method: 'POST', headers: { Accept: 'application/json' }, body: new URLSearchParams(fields) });
  if (res.status >= 500 || res.status === 429) throw new Error(`licence service ${res.status}`);
  return res.json();
}
// A key from some other shop on the same platform must not unlock this product.
const ours = (body) => CONFIG.productId > 0 && body.meta?.product_id === CONFIG.productId;

/** Resolves to 'ok', 'invalid', 'limit' or 'offline'. */
export async function activate(rawKey) {
  const key = rawKey.trim();
  if (!/^[A-Za-z0-9-]{16,64}$/.test(key)) return 'invalid';
  try {
    const known = await call('validate', { license_key: key });
    if (!known.valid || !ours(known)) return 'invalid';
    const body = await call('activate', { license_key: key, instance_name: `web-${crypto.randomUUID().slice(0, 8)}` });
    if (!body.activated) return /limit/i.test(body.error || '') ? 'limit' : 'invalid';
    current = { key, instance: body.instance?.id || '', checked: Date.now() };
    write(current);
    return 'ok';
  } catch {
    return 'offline';
  }
}

/** Refunded or disabled keys stop working; being offline never locks anyone out. */
export async function recheck() {
  if (!current?.key || Date.now() - current.checked < RECHECK_MS) return;
  try {
    const body = await call('validate', { license_key: current.key, instance_id: current.instance });
    current = body.valid && ours(body) ? { ...current, checked: Date.now() } : null;
    write(current);
  } catch { /* try again next time */ }
}
