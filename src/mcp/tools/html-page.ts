/**
 * The content of an HTML page, to put in another one: the original of a reply, a signature. It is read as a browser reads it, then
 * written again, so that nothing of it reaches what is around: not a tag left open or closed twice, not a style, not its own place.
 */
import { parse, serialize, type DefaultTreeAdapterTypes } from 'parse5';
import { escapeHtml } from './markdown-body.js';

type Element = DefaultTreeAdapterTypes.Element;
type Node = DefaultTreeAdapterTypes.ChildNode;

/** Longer threads than any have fewer tags inside one another; writing many more would fail. */
const DEEPEST = 900;

/**
 * Left out of a page: what runs, what dresses more than itself, what shows over the rest, what some mail apps read as tags and
 * others as text, and the comments, of which Outlook reads some as tags.
 */
const OUT = /^(#comment|script|style|title|meta|link|base|template|noscript|iframe|frame|noembed|noframes|xmp|plaintext|object|embed|dialog|svg|math|v:.*)$/;
/** Left out of a style: what would put a text over the ones around. Outlook has names of its own for it. */
const OVER = /^(-[a-z]+-)?(position|transform|translate|rotate|scale|zoom|offset|filter|box-shadow|outline|mso-(element|position|wrap|table-(anchor|left|top|overlap)))/;

/** A style without them, nor a margin that pulls. What is not plainly `name:value` goes too: a comment or an escape may hide one. */
function inPlace(style: string): string {
  return style
    .split(';')
    .filter((one) => {
      const [, name = '', value = ''] = /^\s*([a-z-]+)\s*:([^]*)$/i.exec(one) ?? [];
      return name && !OVER.test(name.toLowerCase()) && !(/^margin/i.test(name) && /[-(\\]/.test(value));
    })
    .join(';');
}

const child = ({ childNodes }: { childNodes: Node[] }, name: string) => childNodes.find(({ nodeName }) => nodeName === name) as Element | undefined;

/** The body of a page, without what to leave out. None for a page too deep. */
function bodyOf(html: string): Element | undefined {
  const page = child(parse(html, { scriptingEnabled: false }), 'html');
  const body = page && child(page, 'body');
  let level = body ? [body] : [];
  for (let depth = 0; level.length; depth++) {
    if (depth > DEEPEST) return undefined;
    for (const node of level) {
      node.childNodes = node.childNodes.filter(({ nodeName }) => !OUT.test(nodeName));
      for (const attribute of node.attrs) if (attribute.name === 'style') attribute.value = inPlace(attribute.value);
    }
    level = level.flatMap(({ childNodes }) => childNodes.filter((node): node is Element => 'childNodes' in node));
  }
  return body;
}

/** The inside of the <body> of a page, or of a fragment. */
export function bodyInner(html: string): string {
  const body = html ? bodyOf(html) : undefined;
  return body ? serialize(body, { scriptingEnabled: false }).trim() : '';
}

/** Content that shows nothing above nor below its own place: a background or a border may be higher than the line it is on. */
export const held = (content: string): string => `<div style="overflow-y:clip">${content}</div>`;

/** A page as a block: its <body> is a <div>, which keeps its style. */
export function asBlock(html: string): string {
  const body = html ? bodyOf(html) : undefined;
  if (!body) return '';
  const attributes = body.attrs.map(({ name, value }) => ` ${name}="${escapeHtml(value)}"`).join('');
  return held(`<div${attributes}>${serialize(body, { scriptingEnabled: false })}</div>`);
}
