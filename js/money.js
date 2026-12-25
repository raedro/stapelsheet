// Exact decimal arithmetic. Amounts are BigInt millionths, so 0.1 + 0.2 is 0.3.
const SCALE = 6;

/** Decimal string to BigInt millionths, or null when it is not a plain decimal. */
export function toMicro(text) {
  const s = String(text ?? '').trim();
  const m = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(s);
  if (!m || (!m[2] && !m[3])) return null;
  const frac = (m[3] || '').padEnd(SCALE + 1, '0');
  let value = BigInt(m[2] || '0') * 1_000_000n + BigInt(frac.slice(0, SCALE));
  if (frac[SCALE] >= '5') value += 1n;
  return m[1] === '-' ? -value : value;
}

export function fromMicro(value) {
  const neg = value < 0n;
  const abs = neg ? -value : value;
  const frac = String(abs % 1_000_000n).padStart(SCALE, '0').replace(/0+$/, '');
  return `${neg ? '-' : ''}${abs / 1_000_000n}${frac ? `.${frac}` : ''}`;
}

export const abs = (v) => (v < 0n ? -v : v);

/** Minor units: most currencies have 2 decimals, several Gulf currencies have 3. */
export const decimals = (currency) =>
  (['BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND'].includes(currency) ? 3 : ['JPY', 'KRW', 'ISK'].includes(currency) ? 0 : 2);

export function display(text, currency) {
  const micro = toMicro(text);
  if (micro === null) return '';
  const places = decimals(currency);
  const unit = 10n ** BigInt(SCALE - places);
  const rounded = (abs(micro) + unit / 2n) / unit;
  const digits = String(rounded).padStart(places + 1, '0');
  const whole = digits.slice(0, digits.length - places).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${micro < 0n && rounded ? '-' : ''}${whole}${places ? `.${digits.slice(-places)}` : ''}`;
}
