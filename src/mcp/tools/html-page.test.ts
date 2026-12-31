import { describe, expect, it } from 'vitest';
import { asBlock, bodyInner } from './html-page.js';

const PAGE =
  '<!DOCTYPE html>\n<html lang="fr"><head><title>Devis</title><base href="https://example.org/"><!--[if mso]><xml></xml><![endif]--><style>p{margin:0}</style></head>' +
  '<body title="a>b" style="display:none"><p>Un</p><script>x("<p>")</script></body></html>';

describe('bodyInner', () => {
  it('keeps a fragment as it is, and leaves out all of a page but its content', () => {
    expect(bodyInner('<p>a</p>')).toBe('<p>a</p>');
    expect(bodyInner('a &lt; b&nbsp;<br/>')).toBe('a &lt; b&nbsp;<br>');
    expect(bodyInner(PAGE)).toBe('<p>Un</p>');
    expect(bodyInner('<html><body style="display:none"><header>Un</header>')).toBe('<header>Un</header>');
    expect(bodyInner('')).toBe('');
  });

  // Some mail apps put the whole page of a message inside the one of its answer: its style would dress the reply too
  it('keeps what comes after a page inside the page, and nothing of the tags of that one', () => {
    expect(bodyInner(`<html><body><p>Avant</p><blockquote>${PAGE}</blockquote><p>Après</p></body></html>`)).toBe(
      '<p>Avant</p><blockquote>\n<p>Un</p></blockquote><p>Après</p>'
    );
  });

  it('closes what is left open, and leaves out what closes nothing: none of it reaches what is around', () => {
    expect(bodyInner('<div><b>Un</div></div></blockquote><!-- fin')).toBe('<div><b>Un</b></div>');
    expect(bodyInner('<table><tr><td>Un</blockquote><td title="')).toBe('<table><tbody><tr><td>Un</td></tr></tbody></table>');
  });

  it.each([
    '<!--[if mso]></div><p>Alice</p><![endif]-->',
    '<noscript><p title="</noscript></div>"></p></noscript>',
    '<xmp></div></xmp>',
    '<iframe></div></iframe>',
    '<template></div><style>p{}</style></template>',
    '<svg><style>p{display:none}</style></svg>',
    '<math><mtext></div></mtext></math>',
    '<dialog open>Alice</dialog>',
    '<v:rect style="top:0"><v:textbox>Alice</v:textbox></v:rect>',
    '<plaintext></div>',
  ])('leaves out what some mail apps read as tags and others as text, or show over the rest: %s', (tag) => {
    expect(bodyInner(`<p>Un</p>${tag}`)).toBe('<p>Un</p>');
  });

  it.each([
    ['position:absolute;color:red', 'color:red'],
    [' POSITION : fixed ;color:red', 'color:red'],
    ['po\\73ition:absolute;color:red', 'color:red'],
    ['position/**/:absolute;/**/position:absolute;color:red', 'color:red'],
    ['margin:0 auto;margin-top:-200px', 'margin:0 auto'],
    ['margin:0 9px -200px;margin-top:calc(0px - 200px)', ''],
    ['-webkit-transform:scale(9);transform:none;box-shadow:0 -200px #fff;outline:200px solid #fff;filter:blur(1px)', ''],
    ['mso-element:frame;mso-table-anchor-vertical:page;mso-table-top:0;mso-list:l0 level1 lfo1', 'mso-list:l0 level1 lfo1'],
    ['margin-left:36pt;text-indent:-18pt;line-height:1;float:left', 'margin-left:36pt;text-indent:-18pt;line-height:1;float:left'],
  ])('leaves a text in its place: %s', (style, kept) => {
    expect(bodyInner(`<p><b style="${style}">Un</b></p>`)).toBe(`<p><b style="${kept}">Un</b></p>`);
  });

  it('takes a short time, and gives nothing of a page too deep to be written', () => {
    expect(bodyInner(`${'<div>'.repeat(100_000)}a`)).toBe('');
    expect(bodyInner(`${'<blockquote><div>'.repeat(200)}a`)).toContain('a</div></blockquote>');
    for (const tag of ['<body "', '<html ', '<script>', '<style>', '<div><br', '<', '</']) {
      const start = performance.now();
      bodyInner(tag.repeat(100_000));
      expect(performance.now() - start, tag).toBeLessThan(2000);
    }
  });
});

describe('asBlock', () => {
  it('makes a block of a page, without its style sheet, which would dress the whole e-mail', () => {
    expect(asBlock(PAGE)).toBe('<div style="overflow-y:clip"><div title="a&gt;b" style="display:none"><p>Un</p></div></div>');
    expect(asBlock('<body style="position:fixed;color:red">Un')).toBe('<div style="overflow-y:clip"><div style="color:red">Un</div></div>');
    expect(asBlock('<p>Un')).toBe('<div style="overflow-y:clip"><div><p>Un</p></div></div>');
    expect(asBlock('')).toBe('');
  });
});
