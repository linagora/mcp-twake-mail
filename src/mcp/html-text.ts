/**
 * What an HTML text says, as plain text, for the approval prompt: read as a browser reads it. An HTML that mail apps show
 * differently must not pass for the text of the same e-mail: only the tags and styles known to be harmless where they are
 * are left out, any other is shown, between ‹ and ›.
 */
import { parse, type DefaultTreeAdapterTypes } from 'parse5';
import { markdownBody } from './tools/markdown-body.js';

type Node = DefaultTreeAdapterTypes.ChildNode;
type Element = DefaultTreeAdapterTypes.Element;

/** Tags that lay a text out without hiding any of it, nor changing what it says: the ones that make lines, then the others. */
const BLOCKS = /^(html|body|p|div|ul|ol|li|dl|dt|dd|h[1-6]|table|caption|tr|blockquote|pre|hr|center|address|figure|figcaption|section|article|header|footer|main|nav)$/;
const INLINE = /^(head|meta|span|br|wbr|b|i|u|em|strong|big|small|mark|code|kbd|samp|var|tt|cite|font|a|thead|tbody|tfoot|td|th|colgroup|col|o:p)$/;
/** The ones with a place of their own, in a table or a list: shown as mere blocks they lose it, and an item its number. */
const PLACED = /^(li|caption|colgroup|col|thead|tbody|tfoot|tr|td|th)$/;
/** The parts of a table, in the order it shows them, whatever the one they are written in. */
const PARTS = ['caption', 'thead', 'tbody', 'tfoot'];
const EMPTY = /^(img|input|link|base|embed|source|track|area|param)$/;
/** The harmless attributes, each as `tag name=value`. */
const ATTRIBUTES = [
  // Mail apps fold a quote, which they know by its class or its id. These are the ones of Twake Mail, for a signature it shows
  /^\S+ (class|id)=tmail[-_]signature(_prefix)?$/,
  /^\S+ (valign|lang|target|rel|role|charset|xmlns[\w:]*|data-(?!marker|smartmail)[\w-]+)=/,
  // Any other puts a table beside the text, or its title below it
  /^(?!table |caption )\S+ align=/,
  /^(table|caption) align=center$/i,
  // Any other changes what marks a list: a letter for a number, a number for a dash
  /^(?!ol |ul |li )\S+ type=/,
  /^(ol type=1|ul type=(disc|circle|square))$/i,
  // A page may be made dark, or too small to be read
  /^meta (name=|content=(?![^]*(dark|width=(?!device-width)|scale=(?!1\b)))|http-equiv=(content-type|content-language|x-ua-compatible)$)/i,
  /^\S+ width=(\d{1,3}(px)?|\d\d?%|100%)$/,
  /^\S+ height=(\d\d?(px|%)?|100%)$/,
  /^\S+ (border|cellpadding|cellspacing|colspan|span|size)=[+-]?\d{1,2}$/,
  // A cell over several rows makes columns of them
  /^\S+ rowspan=1$/,
  /^\S+ clear=(all|both|left|right|none)$/i,
  /^\S+ dir=(ltr|auto)$/i,
];
/** Letters that make a text with `dir="auto"` go from right to left, its other sentences with it. */
const RIGHT_TO_LEFT = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u;

/** How light a colour is, from 0 to 255. */
function lightness(colour: string): number | undefined {
  const names: Record<string, string> = { black: '#000', navy: '#000080', blue: '#00f', green: '#008000', teal: '#008080', maroon: '#800000', purple: '#800080', red: '#f00', gray: '#808080', grey: '#808080', whitesmoke: '#f5f5f5', white: '#fff' };
  const hex = /^#([\da-f]{3}|[\da-f]{6})$/i.exec(names[colour] ?? colour)?.[1];
  const parts = hex?.match(hex.length === 3 ? /./g : /../g)?.map((part) => parseInt(part.padStart(2, part), 16)) ?? /^rgb\((\d+), ?(\d+), ?(\d+)\)$/.exec(colour)?.slice(1).map(Number);
  return parts && 0.2126 * parts[0] + 0.7152 * parts[1] + 0.0722 * parts[2];
}

/** Fonts of text. In others, letters may be ornaments, or so high that what is behind them goes over the lines around. */
const FONTS = new Set(
  (
    'inherit,serif,sans-serif,monospace,system-ui,ui-serif,ui-sans-serif,ui-monospace,-apple-system,blinkmacsystemfont,aptos,arial,arial black,arial narrow,' +
    'avenir,avenir next,bahnschrift,baskerville,book antiqua,brush script mt,calibri,calibri light,cambria,candara,cantarell,century gothic,comic sans ms,' +
    'consolas,constantia,corbel,courier,courier new,dejavu sans,dejavu sans mono,franklin gothic medium,futura,garamond,geneva,georgia,gill sans,helvetica,' +
    'helvetica neue,impact,inter,lato,liberation mono,liberation sans,lucida console,lucida grande,lucida sans,lucida sans unicode,marianne,menlo,merriweather,' +
    'microsoft sans serif,monaco,montserrat,noto sans,noto serif,nunito,open sans,optima,palatino,palatino linotype,poppins,raleway,roboto,roboto mono,' +
    'segoe ui,sf mono,sf pro display,sf pro text,sfmono-regular,source code pro,source sans pro,tahoma,times,times new roman,trebuchet ms,ubuntu,verdana,' +
    'apple color emoji,noto color emoji,segoe ui emoji,segoe ui symbol'
  ).split(','),
);

const FONT_SIZES = [10, 13, 16, 18, 24, 32, 48];
const NAMED_SIZES: Record<string, number> = { 'xx-small': 9, 'x-small': 10, small: 13, medium: 16, large: 18, 'x-large': 24, 'xx-large': 32 };
const SCALES: Record<string, number> = { h1: 2, h2: 1.5, h3: 1.17, h5: 0.83, h6: 0.67, big: 1.2, small: 1 / 1.2 };
/** Browsers show these smaller, at whatever size that is not in pixels. */
const MONOSPACE = /^(code|kbd|samp|tt|pre)$/;

type Rule = [name: RegExp, value: RegExp | ((value: string) => boolean)];
/** The styles that only dress a text up. A colour near white may leave nothing to read. */
const STYLES: Rule[] = [
  [/^(margin|padding)(-(top|right|bottom|left))?$/, /^((auto|0|\d\d?(\.\d+)?p[xt]|\d?(\.\d+)?(r?em|ex))( |$))+$/],
  [/^(font-(weight|style)|text-align|clear)$/, /^[\w-]+$/],
  // Any other cuts a word where a line ends
  [/^(overflow|word)-wrap$/, /^(normal|break-word)$/],
  [/^word-break$/, /^(normal|keep-all)$/],
  [/^(min-|max-)?width$/, /^(auto|none|\d{1,3}(\.\d+)?(p[xt])?|[1-6]?\d(\.\d+)?r?em|\d\d?(\.\d+)?%|100%)$/],
  [/^display$/, /^(block|table)$/],
  // On a box as high as what it holds, which is any here
  [/^overflow-y$/, /^clip$/],
  [/^white-space$/, /^(normal|pre-wrap|pre-line|break-spaces)$/],
  [/^border-radius$/, /^(\d\d?(\.\d+)?(p[xt]|%)?( |$))+$/],
  [/^border(-[a-z-]+)?$/, /^(([a-z]+|#[\da-f]{3,6}|\d(\.\d+)?(p[xt])?)( |$))+$/],
  [/^font-family$/, (value) => value.split(',').every((font) => FONTS.has(font.trim().replace(/^(["'])(.*)\1$/, '$2')))],
  [/^font-size$/, (value) => value in NAMED_SIZES || /^(\d{1,4}(\.\d{1,9})?|\.\d{1,9})(px|pt|r?em|%)$/.test(value)],
  [/^line-height$/, /^(normal|[12](\.\d+)?(em)?|[1-5]\d(\.\d+)?p[xt]|[12]\d\d%)$/],
  [/^vertical-align$/, /^(baseline|top|middle|bottom)$/],
  [/^text-decoration$/, /^(none|underline)$/],
  [/^color$/, (value) => value === 'inherit' || (lightness(value) ?? 255) <= 153],
  [/^background(-color)?$/, (value) => /^(inherit|none|transparent)$/.test(value) || (lightness(value) ?? 0) >= 224],
];
/** Among them, the ones for some words of a line. Much room, that no line end cuts, would push what follows off the screen. */
const INLINE_STYLES: Rule[] = [
  [/^(margin|padding)/, /^((0|\d(\.\d+)?p[xt]|0?\.\d+r?em)( |$))+$/],
  [/^border(-(top|right|bottom|left))?$/, /^(0|none|(1px|thin) (solid|dotted|dashed) \S+)$/],
  [/^border-(?!(top|right|bottom|left|radius)$)/, /^(0|none)$/],
  // Any other makes an exponent of a digit
  [/^vertical-align$/, /^baseline$/],
  [/^/, /^/],
];

interface Declaration {
  name: string;
  value: string;
  written: string;
}

const declarations = (css: string): Declaration[] =>
  css
    .split(';')
    .filter((written) => written.trim())
    .map((written) => {
      const colon = Math.max(written.indexOf(':'), 0);
      const value = written.slice(colon + 1).trim().split(/\s+/).join(' ').toLowerCase();
      return { name: written.slice(0, colon).trim().toLowerCase(), value: value.replace(/ ?!important$/, ''), written: written.trim() };
    });

/** What a tag is, when a style that is harmless elsewhere is not on it. */
interface Place {
  /** Some words of a line. */
  inline?: boolean;
  /** A part of a table or of a list. */
  placed?: boolean;
  /** Whether a width may be less than the one of its words. */
  narrow?: (width: Declaration) => boolean;
}

/** The first rule for a property says whether its value is harmless. */
function harmless(rules: Rule[], { name, value }: Declaration): boolean {
  const rule = rules.find(([known]) => known.test(name))?.[1];
  return typeof rule === 'function' ? rule(value) : Boolean(rule?.test(value));
}

/** The declarations of a style that do more than that: they may hide, move or strike a text, or add one, or load something. */
function oddStyles(styles: Declaration[], { inline, placed, narrow }: Place): string[] {
  return styles
    .filter((style) => {
      const { name } = style;
      if (!harmless(STYLES, style) || (inline && !harmless(INLINE_STYLES, style)) || (placed && name === 'display')) return true;
      // Which of two wins is not worked out
      if (/^(font-size|line-height)$/.test(name) && styles.filter((other) => other.name === name).length > 1) return true;
      return Boolean(narrow?.(style));
    })
    .map(({ written }) => written);
}

/** One that takes much room would push what follows out of the prompt. */
const brief = (text: string): string => (text.length > 300 ? `${text.slice(0, 300)}…` : text);

/** The attributes of a tag that may hide, change or add something. The text gives the one named by `read`. */
function oddAttributes({ tagName, attrs }: Element, styles: Declaration[], place: Place, read?: string): string[] {
  return attrs.flatMap(({ name, value }) => {
    if (name === 'style') {
      const odd = oddStyles(styles, place);
      return odd.length ? [`style="${brief(odd.join(';'))}"`] : [];
    }
    const style = { color: 'color', bgcolor: 'background', face: 'font-family' }[name];
    // In an attribute, what is not a colour makes one all the same: `rgb(240,240,240)` is nearly black
    if (style && !/\(|inherit|none|transparent/i.test(value) && !oddStyles(declarations(`${style}:${value}`), {}).length) return [];
    if (name === read || ATTRIBUTES.some((known) => known.test(`${tagName} ${name}=${value}`))) return [];
    return [value ? `${name}="${brief(value)}"` : name];
  });
}

/** A length in pixels, for a text of that size: none for a word, such as `auto`. */
function pixels(length: string, size: number): number | undefined {
  const [, number, unit = 'px'] = /^(\d+(?:\.\d+)?|\.\d+)(px|pt|r?em|ex|%)?$/.exec(length) ?? [];
  const units: Record<string, number> = { px: 1, pt: 4 / 3, rem: 16, em: size, ex: size / 2, '%': size / 100 };
  return number === undefined ? undefined : Number(number) * units[unit];
}

const last = (styles: Declaration[], property: string): string | undefined => styles.filter(({ name }) => name === property).at(-1)?.value;

/** The size of the text in a tag, in pixels, from the one around; browsers show a monospace font smaller, unless pixels say how big. */
function fontOf(tag: string, styles: Declaration[], fontSize: string, around: Within): Pick<Within, 'size' | 'mono' | 'fixed'> {
  const own = last(styles, 'font-size') ?? '';
  const family = last(styles, 'font-family') ?? (MONOSPACE.test(tag) ? 'monospace' : 'inherit');
  const mono = family === 'inherit' ? around.mono : family === 'monospace';
  const fixed = /(px|pt|rem)$/.test(own) || (around.fixed && /^$|(em|%)$/.test(own));
  const scale = fixed || mono === around.mono ? 1 : mono ? 13 / 16 : 16 / 13;
  let size = around.size * (SCALES[tag] ?? 1);
  if (own) size = NAMED_SIZES[own] ?? pixels(own, around.size) ?? around.size;
  else if (tag === 'font' && fontSize) size = FONT_SIZES[Math.min(Math.max(parseInt(fontSize, 10) + (/^[+-]/.test(fontSize) ? 3 : 0), 1), 7) - 1] ?? around.size;
  return { size: size * scale, mono, fixed };
}

/** How high a line is, in pixels, for a text of a size. By default, as high as its letters are in the highest fonts. */
type Line = (size: number) => number;
const ORDINARY: Line = (size) => 1.4 * size;

function lineOf(styles: Declaration[], size: number, around: Line): Line {
  const own = last(styles, 'line-height');
  if (!own) return around;
  if (/^[\d.]+$/.test(own)) return (text) => Number(own) * text;
  // One with a unit stays the same for the larger text inside
  const height = pixels(own, size);
  return height === undefined ? ORDINARY : () => height;
}

const SIDES = ['top', 'right', 'bottom', 'left'];
/** The room that a style leaves on a side, its border included, in pixels. */
function roomOf(styles: Declaration[], side: string, size: number): number {
  const at = SIDES.indexOf(side);
  return styles
    .filter(({ name }) => /^(margin|padding|border)(-(top|right|bottom|left|width|style))*$/.test(name) && (name.includes(side) || !SIDES.some((one) => name.includes(one))))
    .map(({ name, value }) => {
      const values = value.split(' ');
      if (!name.startsWith('border')) return pixels(values[at] ?? values[at - 2] ?? values[0], size) ?? 0;
      return /^(0|none)/.test(value) ? 0 : Math.max(...values.map((one) => pixels(one, size) ?? 0)) || 5;
    })
    .reduce((sum, room) => sum + room, 0);
}

/** How long the lines of a box are at most, in pixels, from the ones around. A cell gets as wide as its words, up to `max-width`. */
function lengthOf(styles: Declaration[], size: number, around: number, cell: boolean): number {
  const lengths = styles.filter(({ name }) => name === 'max-width' || (name === 'width' && !cell)).map(({ value }) => pixels(value, value.endsWith('%') ? around : size) ?? around);
  return Math.min(around - roomOf(styles, 'left', size) - roomOf(styles, 'right', size), ...lengths);
}

/** How far aside browsers put what is in these, unless a style says it. */
function indentOf(tag: string, styles: Declaration[]): number {
  const property = { ul: 'padding', ol: 'padding', dd: 'margin', blockquote: 'margin', figure: 'margin' }[tag];
  return property && !styles.some(({ name }) => name === property || name === `${property}-left`) ? 40 : 0;
}

/** Whether a link shows the address it goes to. */
function shows(label: string, address: string): boolean {
  const bare = (text: string) => text.trim().replace(/\/$/, '');
  return bare(label) === bare(label.includes(':') ? address : address.replace(/^https?:\/\//i, ''));
}

/** The spaces that no line ends at. */
const GLUE = /[\u00a0\u2007\u202f]+/g;

/** What is told in words, between ‹ and ›. */
const TOLD = {
  en: { lines: (n: number) => `${n} empty lines`, spaces: (n: number) => `${n} spaces`, aside: (px: number) => `${px}px aside`, wide: (px: number) => `${px}px wide`, deep: 'too deep to read', malformed: 'malformed: ' },
  fr: { lines: (n: number) => `${n} lignes vides`, spaces: (n: number) => `${n} espaces`, aside: (px: number) => `décalé de ${px}px`, wide: (px: number) => `large de ${px}px`, deep: 'trop imbriqué pour être lu', malformed: 'mal formé : ' },
};
type Language = keyof typeof TOLD;

/** A text where what would push the words that follow out of sight is told: many empty lines or spaces, words that no line ends between. */
export const tellBlanks = (text: string, language: Language): string =>
  text
    .replace(/\n(?:[^\S\n]*\n){10,}/g, (blank) => `\n\n‹${TOLD[language].lines(blank.split('\n').length - 2)}›\n\n`)
    .replace(/[^\S\n]{50,}/g, ({ length }) => ` ‹${TOLD[language].spaces(length)}› `)
    .replace(/[^ \n]+/g, (run) => (run.split(GLUE).length > 10 ? run.replace(GLUE, '‹nbsp›') : run));

/** How high an ordinary line is, and how wide the narrowest page, in pixels: counted for wide letters, it is a phone for others. */
const LINE = 22;
const WIDTH = 600;

/** Where a line ends: how many quotes hold it, and how high it is when empty, in ordinary lines. */
interface LineEnd {
  quotes: number;
  height: number;
}

const NOTHING = { width: 0, glued: false, told: false };

/** A text being written. */
class Page {
  /** How many parts of it have a word. In pixels, at most: how far tags push one aside, and how wide they are. */
  words = 0;
  aside = 0;
  wide = 0;
  /** How many quotes hold the current line. */
  quotes = 0;
  /** A number is the room above or below, in pixels. */
  private readonly parts: (string | number | LineEnd)[] = [];
  /** Whether words are on the current line, a mark of list aside, and whether a space ends it. */
  private started = false;
  private spaced = true;
  /** The last word of the line: its size, whether a letter ends it, how wide the spaces are since, and what else parts it from the next. */
  private last?: { size: number; letter: boolean; spaces: number; parted: string };
  /** The last words, which no line end parts: how wide they are at most, and whether they are several. */
  private run = NOTHING;

  constructor(readonly language: Language) {}

  /** Text of the e-mail, else what is told. As it is, or as a browser lays it out: spaces and line ends in a row are one space. */
  say(text: string, within?: Within): void {
    const laidOut = within && !within.pre;
    const lines = laidOut ? [text.replace(/[ \t\n\f\r]+/g, ' ')] : text.replaceAll('\t', ' '.repeat(8)).split('\n');
    lines.forEach((line, i) => {
      if (i) this.endLine();
      const part = laidOut && this.spaced && line.startsWith(' ') ? line.slice(1) : line;
      if (!part) return;
      if (within) this.join(part, within);
      else this.last = undefined;
      this.parts.push(part);
      this.spaced = part.endsWith(' ');
      if (!/\S/.test(part)) return;
      this.words++;
      this.started = true;
    });
  }

  /** Tells what makes two words of one, or one of two, between the last one and a text. */
  private join(text: string, within: Within): void {
    const { size } = within;
    text.split(/[^\S\u00a0\u2007\u202f]+/).forEach((words, i) => {
      if (i) this.run = NOTHING;
      this.lengthen(0.85 * size * words.length, words.search(GLUE) >= 0, within);
    });
    const word = text.trim();
    const { last } = this;
    if (last) last.spaces += (word ? text.indexOf(word[0]) : text.length) * size;
    if (!word) return;
    if (last) {
      const [small, large] = [Math.min(last.size, size), Math.max(last.size, size)];
      if (last.spaces && last.spaces < 0.75 * small) this.parts.push(`‹${Math.floor(last.spaces)}px›`);
      else if (!last.spaces && last.letter && /^[\p{L}\p{N}]/u.test(word) && (last.parted || large > 1.3 * small)) this.parts.push(`‹${last.parted || `${Math.floor(size)}px`}›`);
    }
    this.last = { size, letter: /[\p{L}\p{N}\p{M}]$/u.test(word), spaces: (text.length - text.trimEnd().length) * size, parted: '' };
  }

  /** Adds to the last words, which no line end parts. Wider than a line, they are cut anywhere: it is told, once. */
  private lengthen(width: number, glued: boolean, { length, aside }: Within): void {
    const run = { ...this.run, width: this.run.width + width, glued: this.run.glued || glued };
    const cut = !run.told && run.glued && run.width > Math.min(length, WIDTH - aside);
    if (cut) this.parts.push('‹nbsp›');
    this.run = { ...run, told: run.told || cut };
  }

  /** Something that parts the letters around it, told if they are in one word, with the room it takes on a line. */
  part(mark: string, room: number, within: Within): void {
    if (this.last) this.last.parted ||= mark;
    if (room) this.lengthen(room, false, within);
  }

  /** Room above or below, in pixels. */
  leave(room: number): void {
    if (room) this.parts.push(room);
  }

  endLine(height = 0): void {
    this.parts.push({ quotes: this.quotes, height: this.started ? 1 : Math.max(1, Math.round(height / LINE)) });
    this.started = false;
    this.spaced = true;
    this.last = undefined;
    this.run = NOTHING;
  }

  /** Goes to a new line, unless this one has no word yet. */
  newLine(): void {
    if (this.started) this.endLine();
  }

  /** Starts an item of a list. */
  mark(text: string): void {
    this.newLine();
    this.parts.push(text);
  }

  /** How much is written; then what is since. */
  get length(): number {
    return this.parts.length;
  }

  since(length: number): string {
    return this.parts.slice(length).map((part) => (typeof part === 'string' ? part : typeof part === 'number' ? '' : '\n')).join('');
  }

  /** Lines without the spaces that end them, empty ones in a row being one. What puts the words that follow out of sight is told. */
  toString(): string {
    const lines: string[] = [];
    let line = '';
    let empty = 0;
    let room = 0;
    let above = 0;
    for (const part of [...this.parts, { quotes: this.quotes, height: 1 }]) {
      if (typeof part === 'string') line += part;
      else if (typeof part === 'number') room += part;
      else if (!line.trimEnd()) {
        line = '';
        empty += part.height;
      } else {
        const gap = '> '.repeat(Math.min(above, part.quotes));
        const blank = Math.round(empty + room / LINE);
        if (blank > 9) lines.push(gap, `${gap}‹${TOLD[this.language].lines(blank)}›`, gap);
        else if (empty && lines.length) lines.push(gap);
        lines.push('> '.repeat(part.quotes) + line);
        line = '';
        empty = part.height - 1;
        room = 0;
        above = part.quotes;
      }
    }
    return tellBlanks(lines.map((whole) => whole.trimEnd()).join('\n'), this.language).replace(/\u00a0/g, ' ');
  }
}

/** What the tags around say of a text. */
interface Within {
  /** How many they are. */
  tags: number;
  /** In pixels: its size, how far they push it aside, how long and how high its lines are. */
  size: number;
  aside: number;
  length: number;
  line: Line;
  /** Whether its font is monospace, and its size one in pixels. */
  mono: boolean;
  fixed: boolean;
  /** Spaces and line ends are kept. */
  pre?: boolean;
  /** Its letters say which way it goes. */
  auto?: boolean;
  list?: { indent: string; next?: number };
  /** The last part of the table, by its place among them. */
  table?: { part: number };
  /** How many cells the row has so far, and how wide they are. */
  row?: { cells: number; wide: number };
  /** In one of several columns. */
  columns?: boolean;
}

function read(node: Node, page: Page, within: Within): void {
  if (node.nodeName === '#text') {
    const { value } = node as DefaultTreeAdapterTypes.TextNode;
    if (within.auto && RIGHT_TO_LEFT.test(value)) page.say('‹dir="auto"›');
    return page.say(value, within);
  }
  // Some mail apps read comments: <!--[if mso]> …
  if (node.nodeName === '#comment') return page.say(`‹!--${brief((node as DefaultTreeAdapterTypes.CommentNode).data)}--›`);
  if (!('tagName' in node)) return;

  const { tagName: tag } = node;
  const children = 'content' in node ? node.content.childNodes : node.childNodes;
  const given = (attribute: string): string => node.attrs.find(({ name }) => name === attribute)?.value ?? '';
  const number = (attribute: string): number => (given(attribute).includes('%') ? 0 : parseInt(given(attribute), 10) || 0);
  // A style sheet may do anything to any tag: it is told, not worked out
  if (tag === 'style') {
    const sheet = children.map((text) => ('value' in text ? text.value : '')).join('');
    page.say(`‹style ${brief(sheet.trim().split(/\s+/).join(' '))}›`);
    return page.endLine();
  }

  const html = node.namespaceURI === 'http://www.w3.org/1999/xhtml';
  const styles = declarations(given('style'));
  const styled = (name: string, value = /^/): boolean => styles.some((style) => style.name === name && value.test(style.value));
  const placed = PLACED.test(tag);
  const block = BLOCKS.test(tag) || (!placed && tag !== 'br' && styled('display', /^(block|table)$/));
  const cell = /^t[dh]$/.test(tag);
  const inline = !block && !placed;
  // Not a table nor its parts, which are as wide as their words at least
  const box = block && !/^(table|tr|caption)$/.test(tag);
  // A cell is as wide as its words, of which `50%` is a part; and another column would show over the ones wider than their box
  const narrow = ({ name, value }: Declaration): boolean =>
    /^(max-)?width$/.test(name) && /^[\d.]/.test(value) && value !== '100%' && Boolean(value.endsWith('%') ? within.row && box : within.columns && (box || name === 'max-width'));
  const attributes = oddAttributes(node, styles, { inline, placed, narrow }, { a: 'href', ol: 'start', li: 'value' }[tag]);
  // Never shown, unless a style says so
  if (html && tag === 'title' && !attributes.length && !styles.length) return;

  const font = fontOf(tag, styles, given('size'), within);
  const { size } = font;
  const line = lineOf(styles, size, within.line);
  const length = box || cell ? lengthOf(styles, size, within.length, cell) : within.length;
  const room = (side: string): number => roomOf(styles, side, size);
  if (!(size >= 9 && size <= 64)) attributes.push(`${Math.floor(size)}px`);
  // Lines so close that one is over another
  if (line(size) < size - 0.5 && (line !== within.line || size !== within.size)) attributes.push(`line-height:${Math.floor(line(size))}px`);
  // Lines so short that they cut a word
  if (length < 8 * size && (length !== within.length || size !== within.size)) attributes.push(`width:${Math.floor(length)}px`);
  // What is behind some words goes over the lines around, by as much as it is higher than its own
  const behind = tag === 'mark' || styles.some(({ name, value }) => /^(background|border(?!-radius))/.test(name) && !/^(0|none|transparent)/.test(value));
  if (inline && behind && (ORDINARY(size) - line(size)) / 2 + Math.max(room('top'), room('bottom')) > 4) attributes.push(`line-height:${Math.floor(line(size))}px`);
  // A second foot shows above the first
  const { table } = within;
  const part = PARTS.indexOf(tag);
  const moved = table !== undefined && part >= 0 && (part < table.part || (part === table.part && /^(caption|tfoot)$/.test(tag)));
  if (table) table.part = Math.max(table.part, part);
  // By itself, a pre does not wrap its lines
  const known = html && (BLOCKS.test(tag) || INLINE.test(tag)) && (tag !== 'pre' || styled('white-space')) && !moved;
  const odd = !known || attributes.length > 0;
  if (block) page.newLine();
  if (odd) page.say(`‹${brief([tag, ...new Set(attributes)].join(' '))}›`);

  const inside: Within = {
    ...within,
    ...font,
    tags: within.tags + 1,
    aside: within.aside + Math.max(room('left'), room('right')) + indentOf(tag, styles) + number('border') + number('cellpadding') + number('cellspacing'),
    length,
    line,
    pre: within.pre || tag === 'pre' || styled('white-space', /^(pre|break)/),
    auto: given('dir') ? /^auto$/i.test(given('dir')) : within.auto,
  };
  page.aside = Math.max(page.aside, inside.aside);
  let wide = Math.max(number('width'), ...styles.map(({ name, value }) => (/^(min-)?width$/.test(name) && !value.endsWith('%') && pixels(value, size)) || 0));
  if (within.row && (cell || tag === 'col')) wide = within.row.wide += wide * (tag === 'col' ? number('span') || 1 : 1);
  page.wide = Math.max(page.wide, wide && inside.aside + wide);
  if (!inline) page.leave(room('top') + number('height'));

  const words = page.words;
  if (tag === 'br') page.endLine(line(size));
  else if (tag === 'hr') page.say('---');
  else if (tag === 'table') inside.table = { part: -1 };
  else if (tag === 'tr' || tag === 'colgroup') {
    inside.row = { cells: 0, wide: 0 };
    inside.columns = within.columns || children.filter(({ nodeName }) => /^t[dh]$/.test(nodeName)).length > 1;
  } else if (cell && within.row && within.row.cells++) page.say(' | ');
  else if (tag === 'ul' || tag === 'ol') {
    inside.list = { indent: within.list ? `${within.list.indent}  `.slice(0, 20) : '', next: tag === 'ol' ? parseInt(given('start') || '1', 10) || 0 : undefined };
  } else if (tag === 'li') {
    const { list } = within;
    const value = parseInt(given('value'), 10);
    if (list?.next !== undefined && !Number.isNaN(value)) list.next = value;
    page.mark(`${list?.indent ?? ''}${list?.next === undefined ? '-' : `${list.next++}.`} `);
  }
  // Inside a word, it would make two of it
  const parting = odd ? '' : tag === 'wbr' ? tag : inline && (room('left') || room('right')) ? `${tag} style="${brief(given('style'))}"` : '';
  if (inline) page.part(parting, room('left'), inside);

  const quote = tag === 'blockquote';
  if (quote) {
    page.quotes++;
    inside.list = undefined;
  }
  // Nobody writes this, and reading it would fail or take long
  if (inside.tags > 1000 || page.quotes > 50) page.say(`‹${TOLD[page.language].deep}›`);
  else {
    const before = page.length;
    for (const child of children) read(child, page, inside);
    const address = tag === 'a' ? given('href').trim().replace(/^mailto:/i, '') : '';
    if (address && !shows(page.since(before), address)) page.say(` <${address}>`);
  }

  if (inline) page.part(parting, room('right'), inside);
  if (odd && !EMPTY.test(tag)) page.say(`‹/${brief(tag)}›`);
  else if (!odd && page.words === words) {
    // Room without a word, before the next one
    if (block) page.endLine(line(size));
    else if (inline && styles.some(({ name }) => /^(margin|padding|border)/.test(name))) page.say(`‹${tag} style="${brief(given('style'))}"›`);
  }
  if (block) page.newLine();
  if (!inline) page.leave(room('bottom'));
  if (quote) page.quotes--;
}

/** A whole HTML, and the mistakes that a browser mends in it: each mail app does so in its own way, and may show something else. */
function readPage(html: string, language: Language): { page: Page; mistakes: string[] } {
  const page = new Page(language);
  const mistakes: string[] = [];
  const { childNodes } = parse(html, { scriptingEnabled: false, onParseError: ({ code }) => code !== 'missing-doctype' && mistakes.push(code) });
  for (const node of childNodes) read(node, page, { tags: 0, size: 16, mono: false, fixed: false, aside: 0, length: WIDTH, line: ORDINARY });
  return { page, mistakes };
}

/** The text of an HTML, as the approval prompt shows it. `original`: the one that it quotes, whose own mistakes and room are not told. */
export function readHtml(html: string, original = '', language: Language = 'en'): string {
  const own = readPage(html, language);
  const quoted = original === html ? own : readPage(original, language);
  const { page, mistakes } = own;
  const lines = [page.toString()];
  if (mistakes.length > quoted.mistakes.length) lines.push(`‹${TOLD[language].malformed}${[...new Set(mistakes)].join(', ')}›`);
  if (page.aside > quoted.page.aside + 400) lines.push(`‹${TOLD[language].aside(Math.round(page.aside))}›`);
  if (page.wide > Math.max(800, quoted.page.wide + 200)) lines.push(`‹${TOLD[language].wide(Math.round(page.wide))}›`);
  return lines.filter(Boolean).join('\n');
}

/**
 * What a text says, its layout aside: where a line ends, rows of dashes, the marks of a list, the brackets around an address,
 * and one that only says again the word before. A quote is known by the depth of its words, not by its lines. The bars between
 * the cells of a table stay: columns are not read as lines are.
 */
function said(text: string): string {
  const words: string[] = [];
  let depth = '';
  for (const line of text.replace(/(?<![^\s("'«])(\S{1,300}) <(https?:\/\/)?\1\/?>/gi, '$1').split('\n')) {
    const [, marks = '', rest = ''] = /^((?:\s*>)*)\s*([^]*)$/.exec(line) ?? [];
    const own = rest
      .replace(/^-{2,}\s*$/, '--')
      .replace(/^[-*•]\s+/, '• ')
      .replace(/[<(]([^\s<>()]+)[)>]/g, (whole, inner: string) => (/[@/]/.test(inner) ? inner : whole))
      .split(/\s+/)
      .filter(Boolean)
      .join(' ');
    if (!own) continue;
    const quote = marks.replace(/\s/g, '');
    if (quote !== depth) words.push(`\n${quote}`);
    depth = quote;
    words.push(own);
  }
  return words.join(' ');
}

/** Whether the HTML version of an e-mail, as read here, says what its text says, and nothing else. The text may be Markdown. */
export const saysTheSame = (text: string, html: string): boolean =>
  !/[‹›]/.test(html) && [() => text, () => readHtml(markdownBody(text))].some((version) => said(version()) === said(html));
