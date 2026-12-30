import { randomUUID } from 'crypto';

/**
 * Error reports to Sentry, off unless SENTRY_DSN is set.
 *
 * This is a finance app, so a report is built from a short list of safe facts
 * (what failed, the kind of error, where in the code) and nothing else. Error
 * messages are left out because they can quote what someone typed: "invalid
 * input syntax for type numeric: ..." does. The official SDK collects far more
 * by default, which is why this small sender is used instead.
 */

export interface Frame {
  function: string;
  filename: string;
  lineno: number;
  colno: number;
}

export interface SafeReport {
  /** Fixed text from our own code, never built from a request. */
  label: string;
  /** Kind of error, such as TypeError. */
  type: string;
  /** Database or system error code, such as 23505 or ECONNREFUSED. */
  code?: string;
  /** Page of the app, for errors in the browser. */
  page?: string;
  source: 'server' | 'browser';
  /** Newest call last, as Sentry expects. */
  frames: Frame[];
}

const MAX_FRAMES = 20;
const REPEAT_MS = 60_000;
const HOUR_MS = 60 * 60_000;
// The free plan has a monthly quota; one bad hour must not use it up.
const MAX_PER_HOUR = 30;

const lastSent = new Map<string, number>();
let hourStart = 0;
let sentThisHour = 0;

export function resetReportLimits(): void {
  lastSent.clear();
  hourStart = 0;
  sentThisHour = 0;
}

function withinLimits(report: SafeReport, now = Date.now()): boolean {
  if (now - hourStart >= HOUR_MS) {
    hourStart = now;
    sentThisHour = 0;
    lastSent.clear();
  }
  const top = report.frames[report.frames.length - 1];
  const key = [report.label, report.type, report.code, report.page, top?.filename, top?.lineno, top?.colno].join('|');
  if (now - (lastSent.get(key) ?? -Infinity) < REPEAT_MS || sentThisHour >= MAX_PER_HOUR) return false;
  lastSent.set(key, now);
  sentThisHour += 1;
  return true;
}

/** Keeps the path from our own folders on, without the machine's folders. */
const shortPath = (path: string) =>
  path.replace(/^file:\/\//, '').replace(/^.*?\/(?=(?:node_modules|server|api|src|dist)\/)/, '');

export function framesOf(err: unknown): Frame[] {
  if (!(err instanceof Error) || typeof err.stack !== 'string') return [];
  // The stack starts with the message, which must not be read as code.
  const at = err.message ? err.stack.indexOf(err.message) : -1;
  const calls = at >= 0 ? err.stack.slice(at + err.message.length) : err.stack;
  const frames: Frame[] = [];
  for (const line of calls.split('\n')) {
    const match = /^\s+at (?:(?:async )?([\w$.<> [\]]{1,100}?) \()?((?:file:\/\/)?[\w$@./\\: -]{1,300}?):(\d+):(\d+)\)?$/.exec(line);
    if (!match) continue;
    frames.push({
      function: match[1] ?? '<anonymous>',
      filename: shortPath(match[2]),
      lineno: Number(match[3]),
      colno: Number(match[4]),
    });
    if (frames.length === MAX_FRAMES) break;
  }
  return frames.reverse();
}

function parseDsn(dsn: string | undefined): { url: string; key: string } | null {
  if (!dsn) return null;
  try {
    const url = new URL(dsn);
    const parts = url.pathname.split('/').filter(Boolean);
    const project = parts.pop();
    if (!url.username || !project) return null;
    const prefix = parts.length ? `/${parts.join('/')}` : '';
    return { url: `${url.protocol}//${url.host}${prefix}/api/${project}/envelope/`, key: url.username };
  } catch {
    return null;
  }
}

/** Vercel freezes the function after the response; this keeps it up until the report is out. */
function keepAlive(work: Promise<void>): void {
  const context = (globalThis as any)[Symbol.for('@vercel/request-context')]?.get?.();
  context?.waitUntil?.(work);
}

export function sendReport(report: SafeReport): void {
  const target = parseDsn(process.env.SENTRY_DSN);
  if (!target || !withinLimits(report)) return;

  const eventId = randomUUID().replace(/-/g, '');
  const event = {
    event_id: eventId,
    timestamp: Date.now() / 1000,
    platform: report.source === 'browser' ? 'javascript' : 'node',
    level: 'error',
    environment: process.env.VERCEL_ENV || process.env.NODE_ENV || 'development',
    release: process.env.VERCEL_GIT_COMMIT_SHA,
    tags: { source: report.source, code: report.code, page: report.page },
    exception: {
      values: [{
        type: report.type,
        value: report.label,
        stacktrace: report.frames.length
          ? { frames: report.frames.map(f => ({ ...f, in_app: !f.filename.includes('node_modules') })) }
          : undefined,
      }],
    },
  };
  const body = [{ event_id: eventId, sent_at: new Date().toISOString() }, { type: 'event' }, event]
    .map(part => JSON.stringify(part))
    .join('\n');

  keepAlive(
    fetch(target.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-sentry-envelope',
        'X-Sentry-Auth': `Sentry sentry_version=7, sentry_client=oneharbor/1.0, sentry_key=${target.key}`,
      },
      body,
      signal: AbortSignal.timeout(3000),
    }).then(
      res => { if (!res.ok) console.warn('Error report was not accepted:', res.status); },
      () => console.warn('Error report could not be sent'),
    ),
  );
}

/** Logs a failure as before, and reports it when Sentry is set up. */
export function reportError(label: string, err: any): void {
  console.error(`${label}:`, err?.message);
  try {
    const code = typeof err?.code === 'string' && /^[A-Z0-9_]{3,40}$/.test(err.code) ? err.code : undefined;
    const name = /^\w{1,40}$/.test(String(err?.name)) ? String(err.name) : 'Error';
    sendReport({
      label,
      // PostgreSQL errors are all named "error"; their code is five characters.
      type: name === 'error' ? 'DatabaseError' : name,
      code,
      source: 'server',
      frames: framesOf(err),
    });
  } catch {
    // Reporting must never break the request it reports on.
  }
}
