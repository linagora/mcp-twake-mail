/**
 * Body builder: produces a multipart/alternative (text/plain + text/html) JMAP body for the drafts, and
 * for the e-mails sent without htmlBody, with the configured signature appended to both parts.
 */
import type { SignatureContent } from '../../signature/index.js';
import { EMPTY_LINE, escapeHtml, markdownBody } from './markdown-body.js';

export { escapeHtml };

export interface DraftBodyInput {
  body?: string;
  htmlBody?: string;
  signature?: SignatureContent;
  includeSignature?: boolean;
  /** The quoted original of a reply, placed after the signature. */
  quote?: { text: string; html: string };
}

export interface DraftBody {
  textBody: Array<{ partId: string; type: string }>;
  htmlBody: Array<{ partId: string; type: string }>;
  bodyValues: Record<string, { value: string }>;
}

/** Of the HTML made here: without a font, some mail apps take one with serifs. */
const FONT = 'font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5';
export const inPlainFont = (html: string): string => `<div style="${FONT}">\n${html}\n</div>`;

/** The page of a whole e-mail. */
export const htmlPage = (html: string): string => `<!DOCTYPE html><html><body>\n${html}\n</body></html>`;

/** The paragraphs of a signature as lines, as the ones of the text; not when one has a style of its own. */
const asLines = (html: string): string =>
  /<p\s/i.test(html) ? html : html.trim().replace(/<\/p>\s*<p>/gi, `</div>\n${EMPTY_LINE}\n<div>`).replace(/<(\/?)p>/gi, '<$1div>');

/** HTML with the signature one empty line below, in the block Twake Mail makes for its own, by which its editors know it. */
export const signedHtml = (html: string, signature: string): string =>
  `${html}\n${EMPTY_LINE}\n<div data-html-block="signature" class="tmail-signature" style="clear:both;display:block">` +
  `<span class="tmail_signature_prefix">-- </span><br>\n${asLines(signature)}</div>`;

/** The plain text of an original to simple HTML: blank lines split paragraphs, single newlines become <br>. */
export function textToHtml(text: string): string {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  if (!normalized) return '';
  return normalized
    .split(/\n{2,}/)
    .map((para) => `<div>${escapeHtml(para).replace(/\n/g, '<br>\n')}</div>`)
    .join(`\n${EMPTY_LINE}\n`);
}

/**
 * Rough HTML to text, when there is an HTML version only: given by the caller, or of an original. Each expression goes through a
 * text once, whatever it is: a tag that nothing closes ends with the text, and spaces are read from the first one.
 */
export function htmlToText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n\n')
    .replace(/<li\b[^>]*(>|$)/gi, '• ')
    .replace(/<(?=[a-z/!?])[^>]*(>|$)/gi, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/(?<![ \t])[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function buildDraftBody({
  body,
  htmlBody,
  signature,
  includeSignature = true,
  quote,
}: DraftBodyInput): DraftBody {
  let text = body ?? (htmlBody ? htmlToText(htmlBody) : '');
  let html = htmlBody ?? markdownBody(body ?? '');

  if (includeSignature && signature) {
    text = `${text}\n\n-- \n${signature.text}`;
    html = signedHtml(html, signature.html);
  }
  const ours = htmlBody === undefined;
  if (ours) html = inPlainFont(html);

  if (quote) {
    text = `${text}\n\n${quote.text}`;
    // the original keeps the fonts it has
    const quoted = ours ? quote.html.replace(/^(<div [\w-]+="quote")>/, `$1 style="${FONT}">`) : quote.html;
    html = `${html}\n${EMPTY_LINE}\n${quoted}`;
  }

  return {
    textBody: [{ partId: 'text', type: 'text/plain' }],
    htmlBody: [{ partId: 'html', type: 'text/html' }],
    bodyValues: {
      text: { value: text },
      html: { value: htmlPage(html) },
    },
  };
}
