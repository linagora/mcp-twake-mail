import { describe, it, expect } from 'vitest';
import { buildDraftBody, textToHtml, htmlToText } from './draft-body.js';
import { EMPTY_LINE } from './markdown-body.js';
import { buildQuote, findQuote } from './quote.js';

const sig = { text: 'Jane DOE\nACME', html: '<p><strong>Jane DOE</strong><br>ACME</p>' };
/** The signature in the block Twake Mail makes for its own, its paragraphs as lines */
const SIGNED =
  '<div data-html-block="signature" class="tmail-signature" style="clear:both;display:block"><span class="tmail_signature_prefix">-- </span><br>\n' +
  '<div><strong>Jane DOE</strong><br>ACME</div></div>';

describe('textToHtml', () => {
  it('sets paragraphs apart with an empty line and keeps line breaks, escaping HTML', () => {
    expect(textToHtml('Bonjour,\n\nLigne 1\nLigne <2> & co')).toBe(
      `<div>Bonjour,</div>\n${EMPTY_LINE}\n<div>Ligne 1<br>\nLigne &lt;2&gt; &amp; co</div>`
    );
  });
  it('returns empty string for empty input', () => {
    expect(textToHtml('  \n ')).toBe('');
  });
});

describe('htmlToText', () => {
  it('converts basic HTML to readable text', () => {
    expect(htmlToText('<p>Hello <b>you</b></p><p>A&amp;B<br>next</p>')).toBe('Hello you\n\nA&B\nnext');
    expect(htmlToText('<link href="x"><ul><li class="x">un</ul> 3 < 5 et 7 > 6 \t\n<!-- x --><b')).toBe('• un 3 < 5 et 7 > 6');
  });

  // An original without a text version is read here too
  it('takes a short time, whatever the HTML', () => {
    for (const piece of [' ', '\t', '<', '<li', '<!--', '<br', '</p']) {
      const start = performance.now();
      htmlToText(`<p>a${piece.repeat(200_000)}b`);
      expect(performance.now() - start, piece).toBeLessThan(1000);
    }
  });
});

describe('buildDraftBody', () => {
  it('builds multipart text+html with signature on both parts', () => {
    const r = buildDraftBody({ body: 'Bonjour,\n\nMerci.', signature: sig });
    expect(r.textBody).toEqual([{ partId: 'text', type: 'text/plain' }]);
    expect(r.htmlBody).toEqual([{ partId: 'html', type: 'text/html' }]);
    expect(r.bodyValues.text.value).toBe('Bonjour,\n\nMerci.\n\n-- \nJane DOE\nACME');
    expect(r.bodyValues.html.value).toContain('<div>Bonjour,</div>');
    expect(r.bodyValues.html.value).toContain('<strong>Jane DOE</strong>');
    expect(r.bodyValues.html.value).toMatch(/^<!DOCTYPE html>/);
  });

  it('reads the text as Markdown for the HTML, and leaves the text as it is written', () => {
    const { text, html } = buildDraftBody({ body: 'Le **budget** :\n- 5*3*2 € <HT>', signature: sig, quote: { text: '> x', html: '<div data-html-block="quote">Q</div>' } }).bodyValues;
    expect(text.value).toBe('Le **budget** :\n- 5*3*2 € <HT>\n\n-- \nJane DOE\nACME\n\n> x');
    expect(html.value).toContain('<strong>budget</strong>');
    expect(html.value).toContain('5*3*2 € &lt;HT&gt;</li>');
    // one font for the text, its signature and the quote
    expect(html.value).toMatch(/<body>\n<div style="(font-family:[^"]+)">[\s\S]*Jane DOE[\s\S]*<\/div>\n<\/div>\n<div>&nbsp;<\/div>\n<div data-html-block="quote" style="\1">Q<\/div>\n<\/body>/);
  });

  it('leaves an HTML given by the caller, and its quote, without a font of ours', () => {
    expect(buildDraftBody({ htmlBody: '<p>Hi</p>', quote: { text: '> x', html: '<div data-html-block="quote">Q</div>' } }).bodyValues.html.value).toBe(
      `<!DOCTYPE html><html><body>\n<p>Hi</p>\n${EMPTY_LINE}\n<div data-html-block="quote">Q</div>\n</body></html>`
    );
  });

  it('makes a quote that is found again, unchanged, when the draft is written anew', () => {
    const quote = buildQuote({ from: [{ name: 'Bob', email: 'bob@x' }], text: 'Budget ?', html: '<div>Budget ?</div>' }, { language: 'en' });
    const first = buildDraftBody({ body: 'Un', signature: sig, quote }).bodyValues;
    const found = findQuote(first.text.value, first.html.value);
    expect(found?.text).toBe(quote.text);
    const second = buildDraftBody({ body: 'Deux', signature: sig, quote: found }).bodyValues;
    expect(second.html.value).toBe(first.html.value.replace('>Un<', '>Deux<'));
    expect(findQuote(second.text.value, second.html.value)).toEqual(found);
  });

  it('uses htmlBody as given and derives text from it', () => {
    const r = buildDraftBody({ htmlBody: '<p>Hi <em>there</em></p>', signature: sig });
    expect(r.bodyValues.html.value).toContain('<p>Hi <em>there</em></p>');
    expect(r.bodyValues.text.value.startsWith('Hi there')).toBe(true);
  });

  it('puts the signature one empty line below, in the block Twake Mail makes for its own', () => {
    expect(buildDraftBody({ body: 'Merci.\n\nCordialement,', signature: sig }).bodyValues.html.value).toContain(`<div>Cordialement,</div>\n${EMPTY_LINE}\n${SIGNED}`);
    expect(buildDraftBody({ htmlBody: '<p>Cordialement,</p>', signature: sig }).bodyValues.html.value).toContain(`<p>Cordialement,</p>\n${EMPTY_LINE}\n${SIGNED}`);
  });

  it('writes the paragraphs of a signature as lines, and leaves the ones that carry a style of their own', () => {
    const signed = (html: string) => buildDraftBody({ body: 'x', signature: { text: 's', html } }).bodyValues.html.value;
    expect(signed('<p>Jane</p>\n<p>Confidential</p>\n')).toContain(`<br>\n<div>Jane</div>\n${EMPTY_LINE}\n<div>Confidential</div></div>`);
    expect(signed('<p style="color:red">Jane</p><p>ACME</p>')).toContain('<br>\n<p style="color:red">Jane</p><p>ACME</p></div>');
  });

  it('omits signature when includeSignature is false or no signature configured', () => {
    expect(buildDraftBody({ body: 'x', signature: sig, includeSignature: false }).bodyValues.text.value).toBe('x');
    expect(buildDraftBody({ body: 'x' }).bodyValues.html.value).not.toContain('signature');
  });

  it('puts the quote after the signature, inside the HTML body', () => {
    const b = buildDraftBody({
      body: 'OK',
      signature: { text: 'Alice', html: '<p>Alice</p>' },
      quote: { text: 'On …, Bob wrote:\n> Budget ?', html: '<div data-html-block="quote">Q</div>' },
    });
    expect(b.bodyValues.text.value).toBe('OK\n\n-- \nAlice\n\nOn …, Bob wrote:\n> Budget ?');
    const html = b.bodyValues.html.value;
    expect(html.indexOf('Alice')).toBeLessThan(html.indexOf('<div data-html-block="quote"'));
    expect(html.indexOf('<div data-html-block="quote"')).toBeLessThan(html.indexOf('</body>'));
  });
});
