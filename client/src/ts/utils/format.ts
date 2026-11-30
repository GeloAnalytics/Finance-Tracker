export function peso(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  const digits = Math.abs(safe).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${safe < 0 ? '−' : ''}₱${digits}`;
}

/** Reads a design token, for canvas drawing which cannot use var(). */
export function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}
