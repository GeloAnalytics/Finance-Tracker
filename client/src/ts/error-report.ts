// OneHarbor — tells our own server when the app's code breaks, so it can be
// fixed. The error's message is never sent: it can quote what someone typed.

const MAX_REPORTS = 5;
const sent = new Set<string>();

interface Frame {
  function: string;
  filename: string;
  lineno: number;
  colno: number;
}

/** Calls inside the app's own built files, oldest first. */
export function ownFrames(error: Error): Frame[] {
  const stack = String(error.stack ?? '');
  // Chrome starts the stack with "TypeError: message". Firefox and Safari do not.
  const found = error.message ? stack.indexOf(error.message) : -1;
  const at = /^\w+: $/.test(stack.slice(0, Math.max(0, found))) ? found : -1;
  const frames: Frame[] = [];
  for (const line of (at >= 0 ? stack.slice(at + error.message.length) : stack).split('\n')) {
    const place = /(https?:\/\/[^\s()/]+)(\/assets\/[\w.-]{1,100}\.js):(\d+):(\d+)\)?$/.exec(line.trim());
    if (!place || place[1] !== window.location.origin) continue;
    // Chrome writes "at name (url)", Firefox and Safari "name@url".
    const name = /^\s*(?:at (?:async )?([\w$.<>]{1,80}) \(|([\w$.<>]{1,80})@)/.exec(line);
    frames.push({
      function: name?.[1] ?? name?.[2] ?? '<anonymous>',
      filename: place[2],
      lineno: Number(place[3]),
      colno: Number(place[4]),
    });
    if (frames.length === 20) break;
  }
  return frames.reverse();
}

export function reportBrowserError(error: unknown): void {
  // Plain Errors are messages the app itself writes for people, such as "Item
  // not found", and a lost connection is not a fault in the code.
  if (!import.meta.env.PROD || !(error instanceof Error) || error.name === 'Error') return;
  if (/fetch|network|load failed|import/i.test(error.message)) return;

  const frames = ownFrames(error);
  const page = window.location.hash.slice(1).split('?')[0];
  const body = JSON.stringify({ type: error.name, page: /^[a-z-]{1,30}$/.test(page) ? page : undefined, frames });
  if (!frames.length || sent.has(body) || sent.size >= MAX_REPORTS) return;
  sent.add(body);
  void fetch('/api/client-errors', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'omit',
    keepalive: true,
    body,
  }).catch(() => {});
}

export function watchForBrowserErrors(): void {
  window.addEventListener('error', (event) => reportBrowserError(event.error));
  window.addEventListener('unhandledrejection', (event) => reportBrowserError(event.reason));
}
