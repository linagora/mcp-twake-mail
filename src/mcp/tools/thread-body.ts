/**
 * The body of each mail of a thread as get_thread_emails sends it: without the text it quotes from
 * earlier mails, which the thread holds already, unless asked, and cut after the characters it may
 * keep.
 */

import { charactersOf } from '../../transformers/email.js';

/** What stands where quoted text was removed: the first time with where to read it, then short */
const MARKER = '[quoted text removed: includeQuotes: true or get_email gives it]';
const SHORT_MARKER = '[quoted text removed]';

/** A quoted line (RFC 3676): it starts with ">", spaces before it or not */
const QUOTED = /^\s*>/;
/** The line that introduces a quoted block: "On …, X wrote:", "Le …, X a écrit :" */
const ATTRIBUTION = /(?:\bwrote|\ba écrit)\s*:\s*$/i;
/**
 * How an attribution starts, with the time or the address of the sender: a mail client may wrap it,
 * "wrote:" alone on the next line. A sentence that starts with a date gives neither.
 */
const ATTRIBUTION_START = /^\s*(?:On|Le)\s(?=.*(?:\d:\d\d|@))/i;

/** The line Outlook puts above the original it quotes: everything from it on is the original */
const OUTLOOK_SEPARATOR = /^\s*-{2,}\s*(?:Original Message|Message d['’]origine)\s*-{2,}\s*$/i;
/** A line of underscores, which Outlook puts above the headers of the original */
const UNDERSCORES = /^\s*_{10,}\s*$/;
/** The first two headers Outlook puts above the original, "*From:*" in some plain texts */
const FROM_HEADER = /^\s*\*?(?:From|De)\s*:/i;
const SENT_HEADER = /^\s*\*?(?:Sent|Envoyé)\s*:/i;

/** The next line after index that is not blank */
function nextLine(lines: string[], index: number): string {
  return lines.slice(index + 1).find((line) => line.trim()) ?? '';
}

/** Whether the original an Outlook reply quotes starts at this line: everything from it on is quoted */
function startsOutlookQuote(lines: string[], index: number): boolean {
  const line = lines[index];
  if (OUTLOOK_SEPARATOR.test(line)) return true;
  if (UNDERSCORES.test(line)) return FROM_HEADER.test(nextLine(lines, index));
  return FROM_HEADER.test(line) && SENT_HEADER.test(nextLine(lines, index));
}

/**
 * A whole attribution: the time and the address of the sender, then "wrote:". Some mail clients put
 * the original after it as it was, without ">", up to the end of the mail.
 */
const WHOLE_ATTRIBUTION = /^\s*(?:On|Le)\s.*\d:\d\d.*@.*?(?:\bwrote|\ba écrit)\s*:/i;

/** Whether the original a reply quotes without ">" starts at this line: a whole attribution no quoted line follows */
function startsUnmarkedQuote(lines: string[], index: number): boolean {
  const attribution = WHOLE_ATTRIBUTION.exec(lines[index]);
  if (!attribution) return false;
  // the original on the line of its attribution, or on the next ones without ">"
  return lines[index].slice(attribution[0].length).trim() !== '' || !QUOTED.test(nextLine(lines, index));
}

/** Removes the attribution that ends kept, and the line it was wrapped from */
function dropAttribution(kept: string[]): void {
  let last = kept.length - 1;
  while (last >= 0 && !kept[last].trim()) last--;
  if (last < 0 || !ATTRIBUTION.test(kept[last])) return;
  const wrappedFrom = last - 1;
  const wrapped = wrappedFrom >= 0 && !ATTRIBUTION_START.test(kept[last]) && ATTRIBUTION_START.test(kept[wrappedFrom]);
  kept.splice(wrapped ? wrappedFrom : last);
}

/**
 * A text without the blocks it quotes and the line that introduces each, a marker in their place;
 * the lines between them, answers to what they quote, stay.
 * @param text The text of a mail
 * @returns The text as it is when it quotes nothing
 */
export function stripQuotes(text: string): string {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const kept: string[] = [];
  let removed = false;
  for (let i = 0; i < lines.length; i++) {
    if (startsOutlookQuote(lines, i) || startsUnmarkedQuote(lines, i)) {
      kept.push(removed ? SHORT_MARKER : MARKER);
      removed = true;
      break;
    }
    if (!QUOTED.test(lines[i])) {
      kept.push(lines[i]);
      continue;
    }
    // the block goes on over blank lines between quoted ones
    for (let next = i + 1; next < lines.length && (QUOTED.test(lines[next]) || !lines[next].trim()); next++) {
      if (QUOTED.test(lines[next])) i = next;
    }
    // the attribution, blank lines between it and the block or not
    dropAttribution(kept);
    kept.push(removed ? SHORT_MARKER : MARKER);
    removed = true;
  }
  return removed ? kept.join('\n').trimEnd() : text;
}

/**
 * An element that holds quoted HTML: a blockquote, the quote Gmail writes (class gmail_quote) or the
 * one Twake Mail and a reply drafted here write (data-html-block, class before 7.2.0: see quote.ts)
 */
const QUOTE_ELEMENT = /<(blockquote)\b[^>]*>|<(div)\b[^>]*\b(?:class|data-html-block)\s*=\s*["'](?:[^"']*\s)?(?:gmail_quote|quote)(?:\s[^"']*)?["'][^>]*>/i;

/**
 * Where the element that opens at start ends, the ones of its name nested in it counted and those in
 * a comment not; the end of html if it does not
 */
function elementEnd(html: string, start: number, name: string): number {
  const tags = new RegExp(`(<!--[\\s\\S]*?-->)|<(/?)${name}\\b[^>]*>`, 'gi');
  tags.lastIndex = start;
  let depth = 0;
  for (let tag = tags.exec(html); tag; tag = tags.exec(html)) {
    if (tag[1]) continue;
    depth += tag[2] ? -1 : 1;
    if (depth === 0) return tag.index + tag[0].length;
  }
  return html.length;
}

/** A body cut after maxChars characters as a reader counts them, with how many it leaves out and where to read them */
function cutAfter(body: string, maxChars: number): string {
  // a character a reader sees is one code unit or more
  if (body.length <= maxChars) return body;
  const chars = charactersOf(body);
  if (chars.length <= maxChars) return body;
  return `${chars.slice(0, maxChars).join('')}\n[… ${chars.length - maxChars} more characters: get_email gives the whole text]`;
}

/**
 * A body of a mail as a thread sends it: without the text it quotes unless asked, then cut after
 * maxChars characters.
 * @param body The text or HTML of a mail
 * @param options html: the body is HTML; includeQuotes: keep the text it quotes; maxChars: the most characters it keeps
 */
export function threadBody(
  body: string,
  { html, includeQuotes, maxChars }: { html: boolean; includeQuotes: boolean; maxChars: number }
): string {
  const unquoted = includeQuotes ? body : html ? stripHtmlQuotes(body) : stripQuotes(body);
  return cutAfter(unquoted, maxChars);
}

/**
 * An HTML body without the elements it quotes, a marker in their place: the HTML of a mail without
 * a text part.
 * @param html The HTML of a mail
 * @returns The HTML as it is when it quotes nothing
 */
export function stripHtmlQuotes(html: string): string {
  let kept = '';
  let rest = html;
  let removed = false;
  for (let quote = QUOTE_ELEMENT.exec(rest); quote; quote = QUOTE_ELEMENT.exec(rest)) {
    kept += rest.slice(0, quote.index) + (removed ? SHORT_MARKER : MARKER);
    rest = rest.slice(elementEnd(rest, quote.index, (quote[1] ?? quote[2]).toLowerCase()));
    removed = true;
  }
  return kept + rest;
}
