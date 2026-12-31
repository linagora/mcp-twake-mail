import { describe, expect, it } from 'vitest';
import { buildQuote, findQuote } from './quote.js';

const o = {
  from: [{ name: 'Bob DURAND', email: 'bob@x' }],
  sentAt: '2026-10-30T13:02:00Z',
  text: 'Peux-tu valider ?\n> plus ancien',
  html: '<!DOCTYPE html><html><head><style>p{}</style></head><body><p>Peux-tu valider ?</p><script>x()</script></body></html>',
};

describe('buildQuote', () => {
  it('writes the attribution line in French, in the user time zone', () => {
    expect(buildQuote(o, { language: 'fr', timeZone: 'Europe/Paris' }).text.split('\n')[0]).toBe('Le 30/10/2026 à 14:02, Bob DURAND <bob@x> a écrit :');
  });

  it('writes it in English otherwise', () => {
    expect(buildQuote(o, { language: 'en', timeZone: 'UTC' }).text.split('\n')[0]).toBe('On 2026-10-30 13:02, Bob DURAND <bob@x> wrote:');
  });

  it('prefixes every text line, nesting earlier quotes', () => {
    expect(buildQuote(o, { language: 'en', timeZone: 'UTC' }).text.split('\n').slice(1)).toEqual(['> Peux-tu valider ?', '>> plus ancien']);
  });

  it('quotes the HTML body in the block Twake Mail makes for its own, without scripts or styles', () => {
    const { html } = buildQuote(o, { language: 'en', timeZone: 'UTC' });
    expect(html).toMatch(/^<div data-html-block="quote"><cite style="[^"]+">On 2026-10-30 13:02, Bob DURAND &lt;bob@x&gt; wrote:<\/cite><blockquote type="cite" style="[^"]+"><div style="overflow-y:clip"><p>Peux-tu valider \?<\/p><\/div><\/blockquote><\/div>$/);
    expect(html).not.toMatch(/script|<style/);
  });

  // Twake Mail and Gmail write an empty line as `<div><br></div>`, which the editor of Twake Mail shows as two lines
  it('writes the empty lines of the original so that Twake Mail shows one', () => {
    const lines = '<div dir="ltr">Bonjour,<div><br></div><div class="x"><br clear="all"></div><p><br/></p><div>a<br></div></div>';
    expect(buildQuote({ ...o, html: lines }, { language: 'fr' }).html).toContain(
      '<div dir="ltr">Bonjour,<div>&nbsp;</div><div class="x">&nbsp;</div><p>&nbsp;</p><div>a<br></div></div>'
    );
  });

  it('leaves the signature and the quote of the original as plain content: they are not the ones of the reply', () => {
    const answered =
      '<div>Oui.</div><div data-html-block="signature" data-html-block-display="inline" class="tmail-signature">Bob</div><div data-html-block="quote"><cite>Alice :</cite><blockquote>?</blockquote></div>';
    const { html } = buildQuote({ ...o, html: answered }, { language: 'fr' });
    expect(html.match(/data-html-block/g)).toHaveLength(1);
    expect(html).toContain('<div class="tmail-signature-blocked">Bob</div><div><cite>Alice :</cite><blockquote>?</blockquote></div>');
  });

  it('falls back to the text, then to the attribution line alone', () => {
    expect(buildQuote({ ...o, html: undefined }, { language: 'en' }).html).toContain('Peux-tu valider ?');
    const empty = buildQuote({ from: o.from }, { language: 'en' });
    expect(empty.text).toBe('Bob DURAND <bob@x> wrote:');
    expect(empty.html).toMatch(/^<div data-html-block="quote"><cite style="[^"]+">Bob DURAND &lt;bob@x&gt; wrote:<\/cite><\/div>$/);
  });

  it('quotes the text of an HTML-only original', () => {
    expect(buildQuote({ ...o, text: undefined }, { language: 'en', timeZone: 'UTC' }).text.split('\n').slice(1)).toEqual(['> Peux-tu valider ?']);
  });
});

describe('findQuote', () => {
  const text = 'Oui.\n\nLe …, Bob a écrit :\n> Budget ?';

  it('finds the quote of a draft Twake Mail saved: no <html> nor <body>, and an empty line below the attribution', () => {
    const quote = '<div data-html-block="quote"><cite style="text-align: left;display: block;">Le …, Bob a écrit :</cite><blockquote><div>Budget ?</div></blockquote></div>';
    const saved = 'Oui.\n\nLe …, Bob a écrit :\n\n> Budget ?\n>\n> Bob';
    expect(findQuote(saved, `<div>Oui.</div>${quote}`)).toEqual({ text: 'Le …, Bob a écrit :\n\n> Budget ?\n>\n> Bob', html: quote });
  });

  it('finds the one of a draft made before 7.2.0', () => {
    const quote = '<div class="quote" style="font-size:14px"><p>Le …, Bob a écrit :</p><blockquote type="cite"><p>Budget ?</p></blockquote></div>';
    expect(findQuote(text, `<!DOCTYPE html><html><body>\n<p>Oui.</p>\n<br>\n${quote}\n</body></html>`)?.html).toBe(quote);
  });

  it('takes a short time, whatever the draft', () => {
    const start = performance.now();
    expect(findQuote(text, '<div class="quote">'.repeat(40_000))).toBeUndefined();
    expect(performance.now() - start).toBeLessThan(1000);
  });
});
