// Web addresses written in a note, made clickable. Only http and https are
// ever turned into links.
import { escapeHtml } from '../../utils/sanitize.js';

const ADDRESS = /\b(?:https?:\/\/|www\.)[^\s<>"']+/gi;

export interface Link {
  start: number;
  text: string;
  href: string;
}

/** Drops the punctuation that usually ends the sentence, not the address. */
function trimAddress(address: string): string {
  let text = address;
  while (/[.,;:!?\]}]$/.test(text) || (text.endsWith(')') && !text.includes('('))) text = text.slice(0, -1);
  return text;
}

export function findLinks(value: string): Link[] {
  return [...value.matchAll(ADDRESS)].map((match) => {
    const text = trimAddress(match[0]);
    return { start: match.index, text, href: /^www\./i.test(text) ? `https://${text}` : text };
  });
}

export const anchor = (link: Link) =>
  `<a href="${escapeHtml(link.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(link.text)}</a>`;

/** The text as safe HTML, with its addresses as links. */
export function linkify(value: string): string {
  let html = '';
  let at = 0;
  for (const link of findLinks(value)) {
    html += escapeHtml(value.slice(at, link.start)) + anchor(link);
    at = link.start + link.text.length;
  }
  return html + escapeHtml(value.slice(at));
}
