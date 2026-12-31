/**
 * The HTML version of an e-mail, made from its text read as Markdown.
 *
 * The user approves the text: the HTML says the same, neither less nor more. So HTML tags and entities stay text, an
 * image is a link, a link leads to the web, a mailbox or a phone, and what Markdown takes away from ordinary text stays:
 * the stars of `5*3*2`, the first bar of `\\server\share`, a row of dashes under a line.
 */
import { Marked, Tokenizer, type Token, type Tokens } from 'marked';

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * An empty line of an e-mail. A line of its own, as the editor of Twake Mail drops the margins of the drafts it opens; and
 * with a space, as it shows `<div><br></div>`, which it writes itself, as two lines.
 */
export const EMPTY_LINE = '<div>&nbsp;</div>';

/** What has an empty line below, and above: a title goes with its text, and that editor makes room around a list. */
const LINE_BELOW = new Set(['paragraph', 'list', 'blockquote', 'table', 'code', 'hr']);
const LINE_ABOVE = new Set(['paragraph', 'heading', 'blockquote', 'table', 'code', 'hr']);

/** The blocks of a text, `space` only where the e-mail has an empty line. */
function apart(tokens: Token[]): Token[] {
  const blocks = tokens.filter(({ type }) => type !== 'space');
  return blocks.flatMap((block, i) =>
    i > 0 && LINE_BELOW.has(blocks[i - 1].type) && LINE_ABOVE.has(block.type) ? [{ type: 'space', raw: '' }, block] : [block]
  );
}

const LINE = '1px solid #cccccc';
const MONOSPACE = 'font-family:Consolas,Menlo,monospace;font-size:13px';
/** On each tag, as mail apps drop style sheets. No colour of text nor background: a dark theme changes one without the other. */
const STYLES: Record<string, string> = {
  h1: 'margin:0 0 4px;font-size:20px',
  h2: 'margin:0 0 4px;font-size:17px',
  h3: 'margin:0 0 4px;font-size:15px',
  h4: 'margin:0 0 4px;font-size:14px',
  h5: 'margin:0 0 4px;font-size:14px',
  h6: 'margin:0 0 4px;font-size:14px',
  ul: 'margin:0;padding-left:24px',
  ol: 'margin:0;padding-left:24px',
  li: 'margin:0 0 4px',
  blockquote: 'margin:0;padding-left:12px;border-left:3px solid #cccccc',
  table: 'border-collapse:collapse',
  th: `padding:6px 10px;border:${LINE}`,
  td: `padding:6px 10px;border:${LINE}`,
  pre: `margin:0;padding:10px;border:${LINE};white-space:pre-wrap;${MONOSPACE}`,
  code: MONOSPACE,
  hr: `margin:0;border:0;border-top:${LINE}`,
};

/** Whether a mark that stands between these two texts is inside a word or a number. */
const insideWord = (before: string, after: string) => /[\p{L}\p{N}]$/u.test(before) && /^[\p{L}\p{N}]/u.test(after);

/** A link of an e-mail, its text already in HTML; an address that leads elsewhere is written, not linked. */
function link(address: string, html: string): string {
  const url = URL.canParse(address) ? new URL(address) : undefined;
  if (!url || !['http:', 'https:', 'mailto:', 'tel:'].includes(url.protocol)) return `${html} (${escapeHtml(address)})`;
  return `<a href="${escapeHtml(url.href)}">${html}</a>`;
}

const notHere = () => undefined;

const markdown = new Marked({
  gfm: true,
  breaks: true,
  tokenizer: {
    // each would take a part of the text away, or show it as something else
    html: notHere,
    tag: notHere,
    def: notHere,
    lheading: notHere,
    code: notHere,
    // a bar is undone before a mark that no Windows path holds: `\\server\_archives` keeps its own
    escape(src) {
      const [raw, mark] = /^\\([!-/:-@[-`{-~])/.exec(src) ?? [];
      return raw ? { type: 'escape', raw, text: '*`[]#>|~'.includes(mark) ? mark : raw } : undefined;
    },
    emStrong(src, masked, previous = '') {
      const marks = /^(?:\*+|_+)/.exec(src)?.[0];
      if (!marks) return undefined;
      // `__init__` is a name: bold is `**`
      const token = marks.startsWith('__') ? undefined : Tokenizer.prototype.emStrong.call(this, src, masked, previous);
      if (token && !insideWord(previous, token.text) && !insideWord(token.text, src.slice(token.raw.length))) return token;
      // all the marks are text: one left out would be read again, the second star of `2**5` for one
      return { type: 'text', raw: marks, text: marks } as unknown as Tokens.Em;
    },
    // one tilde means "about"
    del: (src) => (src.startsWith('~~') ? false : undefined),
  },
  renderer: {
    space: () => `${EMPTY_LINE}\n`,
    paragraph({ tokens }) {
      return `<div>${this.parser.parseInline(tokens)}</div>\n`;
    },
    blockquote({ tokens }) {
      return `<blockquote>\n${this.parser.parse(apart(tokens))}</blockquote>\n`;
    },
    // as written: in `text`, marked has turned the entities into what they stand for, an unseen character for one
    text(token) {
      if ('tokens' in token && token.tokens) return this.parser.parseInline(token.tokens);
      return escapeHtml(token.type === 'escape' ? token.text : token.raw);
    },
    // what follows the first marks of a block is its language, not shown, when it is one word; else it is text
    code({ text, lang }) {
      return `<pre><code>${escapeHtml(!lang || /^[a-z][\w+#.-]*$/i.test(lang) ? text : `${lang}\n${text}`)}</code></pre>\n`;
    },
    link({ href, tokens }) {
      return link(href, this.parser.parseInline(tokens));
    },
    image: ({ href, text }) => link(href, escapeHtml(text || href)),
    // a list keeps the numbers of the text: HTML would count again from the first
    listitem({ raw, tokens }) {
      const number = /^\s*(\d+)[.)]/.exec(raw)?.[1];
      return `<li${number ? ` value="${Number(number)}"` : ''}>${this.parser.parse(apart(tokens))}</li>\n`;
    },
    checkbox: ({ checked }) => (checked ? '☑ ' : '☐ '),
    tablecell({ header, align, tokens }) {
      const tag = header ? 'th' : 'td';
      return `<${tag} align="${align ?? 'left'}">${this.parser.parseInline(tokens)}</${tag}>\n`;
    },
  },
});

/** A line that starts with so many quotes and lists, one inside the other, that reading them would fail. Nobody writes it. */
const TOO_DEEP = /^([ \t]*(>|([-+*]|\d{1,9}[.)])(?=[ \t]))){50}/m;

/** The text of an e-mail as HTML. Every `<` of the text is escaped: the tags found here are the ones made above. */
export function markdownBody(text: string): string {
  // Marked takes long to read many spaces in a row, and HTML shows them as one
  const source = text.trim().replace(/ {100,}/g, ' '.repeat(100));
  if (TOO_DEEP.test(source)) return `<div>${escapeHtml(source).replaceAll('\n', '<br>')}</div>`;
  const html = markdown.parser(apart(markdown.lexer(source)));
  return html.replace(/<([a-z][a-z0-9]*)/g, (tag, name: string) => (STYLES[name] ? `${tag} style="${STYLES[name]}"` : tag)).trim();
}
