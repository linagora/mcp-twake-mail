import { describe, it, expect } from 'vitest';
import { buildDraftBody, textToHtml, htmlToText } from './draft-body.js';
import { findQuote } from './quote.js';

const sig = { text: 'Jane DOE\nACME', html: '<p><strong>Jane DOE</strong><br>ACME</p>' };

describe('textToHtml', () => {
  it('splits paragraphs and keeps line breaks, escaping HTML', () => {
    expect(textToHtml('Bonjour,\n\nLigne 1\nLigne <2> & co')).toBe(
      '<p>Bonjour,</p>\n<p>Ligne 1<br>\nLigne &lt;2&gt; &amp; co</p>'
    );
  });
  it('returns empty string for empty input', () => {
    expect(textToHtml('  \n ')).toBe('');
  });
});

describe('htmlToText', () => {
  it('converts basic HTML to readable text', () => {
    expect(htmlToText('<p>Hello <b>you</b></p><p>A&amp;B<br>next</p>')).toBe('Hello you\n\nA&B\nnext');
  });
});

describe('buildDraftBody', () => {
  it('builds multipart text+html with signature on both parts', () => {
    const r = buildDraftBody({ body: 'Bonjour,\n\nMerci.', signature: sig });
    expect(r.textBody).toEqual([{ partId: 'text', type: 'text/plain' }]);
    expect(r.htmlBody).toEqual([{ partId: 'html', type: 'text/html' }]);
    expect(r.bodyValues.text.value).toBe('Bonjour,\n\nMerci.\n\n-- \nJane DOE\nACME');
    expect(r.bodyValues.html.value).toMatch(/<p style="[^"]+">Bonjour,<\/p>/);
    expect(r.bodyValues.html.value).toContain('<strong>Jane DOE</strong>');
    expect(r.bodyValues.html.value).toMatch(/^<!DOCTYPE html>/);
  });

  it('reads the text as Markdown for the HTML, and leaves the text as it is written', () => {
    const { text, html } = buildDraftBody({ body: 'Le **budget** :\n- 5*3*2 € <HT>', signature: sig, quote: { text: '> x', html: '<div class="quote">Q</div>' } }).bodyValues;
    expect(text.value).toBe('Le **budget** :\n- 5*3*2 € <HT>\n\n-- \nJane DOE\nACME\n\n> x');
    expect(html.value).toContain('<strong>budget</strong>');
    expect(html.value).toContain('5*3*2 € &lt;HT&gt;</li>');
    // one font for the text, its signature and the quote
    expect(html.value).toMatch(/<body>\n<div style="(font-family:[^"]+)">[\s\S]*Jane DOE[\s\S]*<\/div>\n<\/div>\n<br>\n<div class="quote" style="\1">Q<\/div>\n<\/body>/);
  });

  it('leaves an HTML given by the caller, and its quote, without a font of ours', () => {
    expect(buildDraftBody({ htmlBody: '<p>Hi</p>', quote: { text: '> x', html: '<div class="quote">Q</div>' } }).bodyValues.html.value).toBe(
      '<!DOCTYPE html><html><body>\n<p>Hi</p>\n<br>\n<div class="quote">Q</div>\n</body></html>'
    );
  });

  it('makes a quote that is found again, unchanged, when the draft is written anew', () => {
    const quote = { text: 'On …, Bob wrote:\n> Budget ?', html: '<div class="quote"><p>On …, Bob wrote:</p><blockquote><div>Budget ?</div></blockquote></div>' };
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

  it('leaves one empty line before the signature: its margin joins the one of the last paragraph, where a <br> would add to it', () => {
    const signed = '<div class="signature" style="margin-top:14px;color:#555555">-- <br>\n<p><strong>Jane DOE</strong>';
    expect(buildDraftBody({ body: 'Merci.\n\nCordialement,', signature: sig }).bodyValues.html.value).toContain(`Cordialement,</p>\n${signed}`);
    expect(buildDraftBody({ htmlBody: '<p>Cordialement,</p>', signature: sig }).bodyValues.html.value).toContain(`<p>Cordialement,</p>\n${signed}`);
  });

  it('omits signature when includeSignature is false or no signature configured', () => {
    expect(buildDraftBody({ body: 'x', signature: sig, includeSignature: false }).bodyValues.text.value).toBe('x');
    expect(buildDraftBody({ body: 'x' }).bodyValues.html.value).not.toContain('signature');
  });

  it('puts the quote after the signature, inside the HTML body', () => {
    const b = buildDraftBody({
      body: 'OK',
      signature: { text: 'Alice', html: '<p>Alice</p>' },
      quote: { text: 'On …, Bob wrote:\n> Budget ?', html: '<div class="quote">Q</div>' },
    });
    expect(b.bodyValues.text.value).toBe('OK\n\n-- \nAlice\n\nOn …, Bob wrote:\n> Budget ?');
    const html = b.bodyValues.html.value;
    expect(html.indexOf('Alice')).toBeLessThan(html.indexOf('<div class="quote"'));
    expect(html.indexOf('<div class="quote"')).toBeLessThan(html.indexOf('</body>'));
  });
});
