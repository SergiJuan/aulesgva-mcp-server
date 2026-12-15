const pad = (n: number) => String(n).padStart(2, '0');

export function formatLocal(ts: number, timeZone: string): string {
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date(ts * 1000));
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? '';
  const hour = g('hour') === '24' ? '00' : g('hour');
  return `${g('year')}-${g('month')}-${g('day')} ${hour}:${g('minute')}`;
}

export function relative(ts: number, now = Date.now() / 1000): string {
  const diff = Math.round(ts - now);
  const abs = Math.abs(diff);
  const d = Math.floor(abs / 86400);
  const h = Math.floor((abs % 86400) / 3600);
  const m = Math.floor((abs % 3600) / 60);
  const body = d > 0 ? `${d}d ${pad(h)}h` : h > 0 ? `${h}h ${pad(m)}m` : `${m}m`;
  return diff >= 0 ? `en ${body}` : `hace ${body}`;
}

/** "2026-12-20 15:38 (en 5d 20h)" or null when the timestamp is 0/undefined. */
export function when(ts: number | null | undefined, timeZone: string, now?: number): string | null {
  if (!ts) return null;
  return `${formatLocal(ts, timeZone)} (${relative(ts, now)})`;
}
