/**
 * Body builder: produces a multipart/alternative (text/plain + text/html) JMAP body for the drafts, and
 * for the e-mails sent without htmlBody, with the configured signature appended to both parts.
 */
import type { SignatureContent } from '../../signature/index.js';
import { escapeHtml, markdownBody } from './markdown-body.js';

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

/** HTML with the signature below, one empty line away: a margin joins the one of a last paragraph, where a <br> adds to it. */
export const signedHtml = (html: string, signature: string): string =>
  `${html}\n<div class="signature" style="margin-top:14px;color:#555555">-- <br>\n${signature}</div>`;

/** The plain text of an original to simple HTML: blank lines split paragraphs, single newlines become <br>. */
export function textToHtml(text: string): string {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  if (!normalized) return '';
  return normalized
    .split(/\n{2,}/)
    .map((para) => `<p>${escapeHtml(para).replace(/\n/g, '<br>\n')}</p>`)
    .join('\n');
}

/** Rough HTML to text, used only when the caller gives htmlBody without body. */
export function htmlToText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+\n/g, '\n')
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
    html = `${html}\n<br>\n${ours ? quote.html.replace('<div class="quote">', `<div class="quote" style="${FONT}">`) : quote.html}`;
  }

  return {
    textBody: [{ partId: 'text', type: 'text/plain' }],
    htmlBody: [{ partId: 'html', type: 'text/html' }],
    bodyValues: {
      text: { value: text },
      html: { value: `<!DOCTYPE html><html><body>\n${html}\n</body></html>` },
    },
  };
}
