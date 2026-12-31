/**
 * The quoted original below a reply: the attribution line ("On …, X wrote:"), then the original
 * text with "> " lines (RFC 3676) and its HTML in a blockquote.
 */
import type { JmapClient } from '../../jmap/client.js';
import { escapeHtml, htmlToText, textToHtml } from './draft-body.js';
import { bodyInner, held } from './html-page.js';
import { formatAddress, ORIGINAL_PROPERTIES, type Original } from './reply.js';

export interface QuoteSource extends Original {
  text?: string;
  html?: string;
}

function when(iso: string | null | undefined, language: 'en' | 'fr', timeZone?: string): string | undefined {
  if (!iso) return undefined;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return undefined;
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  );
  return language === 'fr' ? `Le ${p.day}/${p.month}/${p.year} à ${p.hour}:${p.minute}` : `On ${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

function attribution(o: QuoteSource, language: 'en' | 'fr', timeZone?: string): string {
  const who = o.from?.[0] ? formatAddress(o.from[0]) : language === 'fr' ? 'Votre correspondant' : 'Your correspondent';
  const date = when(o.sentAt ?? o.receivedAt, language, timeZone);
  const verb = language === 'fr' ? 'a écrit :' : 'wrote:';
  return date ? `${date}, ${who} ${verb}` : `${who} ${verb}`;
}

/**
 * The HTML of an original once quoted: its empty lines written so that the editor of Twake Mail shows one (see EMPTY_LINE),
 * and its own signature and quote mere content, which that editor would else take for the ones of the reply.
 */
function asContent(html: string): string {
  return bodyInner(html)
    .replace(/(<(div|p)\b[^<>]*>)\s*<br\b[^<>]*>\s*(<\/\2>)/gi, '$1&nbsp;$3')
    .replace(/\sdata-html-block(?:-display)?="[^"]*"/g, '')
    .replaceAll('class="tmail-signature"', 'class="tmail-signature-blocked"');
}

export function buildQuote(o: QuoteSource, opts: { language: 'en' | 'fr'; timeZone?: string }): { text: string; html: string } {
  const header = attribution(o, opts.language, opts.timeZone);
  const source = (o.text ?? (o.html ? htmlToText(bodyInner(o.html)) : '')).replace(/\r\n/g, '\n').trimEnd();
  const lines = source ? source.split('\n').map((l) => (l.startsWith('>') ? `>${l}` : `> ${l}`)) : [];
  const inner = asContent(o.html ?? '') || textToHtml(o.text ?? '');
  // the block Twake Mail makes for its own quotes, by which its editors know it
  const quoted = inner ? `<blockquote type="cite" style="margin:0 8px;padding:0 12px;border-left:5px solid #eee">${held(inner)}</blockquote>` : '';
  return {
    text: [header, ...lines].join('\n'),
    html: `<div data-html-block="quote"><cite style="text-align:left;display:block">${escapeHtml(header)}</cite>${quoted}</div>`,
  };
}

type Part = { partId: string | null; type: string };
/** An original as Email/get gives it with its bodies. */
export type OriginalWithBody = Original & { textBody?: Part[]; htmlBody?: Part[]; bodyValues?: Record<string, { value: string }> };

/** The quote of an original from its plain text and HTML, each only when the server has that part. */
export function quoteOriginal(o: OriginalWithBody, opts: { language: 'en' | 'fr'; timeZone?: string }): { text: string; html: string } {
  const value = (parts: Part[] | undefined, type: string) => {
    const part = parts?.find((p) => p.type === type);
    return part ? o.bodyValues?.[part.partId ?? '']?.value : undefined;
  };
  return buildQuote({ ...o, text: value(o.textBody, 'text/plain'), html: value(o.htmlBody, 'text/html') }, opts);
}

/**
 * The quote of a stored reply draft, made from its original again: one that was changed since, or made up, is not the same.
 * None when the original cannot be read.
 */
export async function quoteAgain(
  jmap: JmapClient,
  { threadId, inReplyTo }: { threadId?: string; inReplyTo?: string[] | null },
  opts: { language: 'en' | 'fr'; timeZone?: string }
): Promise<{ text: string; html: string } | undefined> {
  if (!threadId || !inReplyTo?.length) return undefined;
  try {
    const accountId = jmap.getPrimaryAccountId();
    const [, thread] = await jmap.requestSettled((b) => {
      const get = b.call('Thread/get', { accountId, ids: [threadId] });
      return [get, b.call('Email/get', { accountId, '#ids': get.ref('/list/*/emailIds'), properties: ['id', 'messageId'] })] as const;
    });
    const original = thread.ok ? thread.value.list.find(({ messageId }) => messageId?.includes(inReplyTo[0])) : undefined;
    if (!original) return undefined;
    const { list } = await jmap.call('Email/get', {
      accountId,
      ids: [original.id],
      properties: [...ORIGINAL_PROPERTIES, 'textBody', 'htmlBody', 'bodyValues'],
      fetchTextBodyValues: true,
      fetchHTMLBodyValues: true,
    });
    return list[0] && quoteOriginal(list[0], opts);
  } catch {
    return undefined;
  }
}

/**
 * The quote of an existing reply draft (as buildQuote made it, `class="quote"` before 7.2.0, or as Twake Mail saved it),
 * to keep it when the draft's body changes: the attribution line and its "> " lines at the end of the text, the quote
 * block at the end of the HTML.
 */
export function findQuote(text: string | undefined, html = ''): { text: string; html: string } | undefined {
  const t = /(?:^|\n\n)([^\n]+\n\n?>[^\n]*(?:\n>[^\n]*)*)\s*$/.exec(text?.replace(/\r\n/g, '\n') ?? '');
  const from = html.search(/<div (?:data-html-block|class)="quote"/);
  const h = from < 0 ? null : /^[^]*<\/div>(?=\s*(?:<\/body>|$))/.exec(html.slice(from));
  return t && h ? { text: t[1], html: h[0] } : undefined;
}
