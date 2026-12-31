import { describe, it, expect } from 'vitest';
import { markdownBody } from './markdown-body.js';

/** What the reader sees: the text of the HTML, without its tags. */
const seen = (html: string) =>
  html
    .replace(/<br>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .trim();
/** The tags alone, to read the structure without the styles. */
const bare = (html: string) => html.replace(/ style="[^"]*"/g, '').replace(/>\n+</g, '><').trim();

describe('markdownBody', () => {
  it('formats what an assistant writes in an e-mail', () => {
    expect(bare(markdownBody('Bonjour,\n\nLe **budget** est *validé* :\n- 3 000 € ;\n- voir [le devis](https://example.com/devis?a=1&b=2).\n\nMerci,\nAlice'))).toBe(
      '<p>Bonjour,</p><p>Le <strong>budget</strong> est <em>validé</em> :</p>' +
        '<ul><li>3 000 € ;</li><li>voir <a href="https://example.com/devis?a=1&amp;b=2">le devis</a>.</li></ul>' +
        '<p>Merci,<br>Alice</p>'
    );
    expect(bare(markdownBody('## Suite\n> cité\n\n---\n`npm ci`\n```sh\nls <dossier>\n```'))).toBe(
      '<h2>Suite</h2><blockquote><p>cité</p></blockquote><hr><p><code>npm ci</code></p><pre><code>ls &lt;dossier&gt;</code></pre>'
    );
    expect(bare(markdownBody('| Poste | Prix |\n|---|--:|\n| Audit | 10 |'))).toBe(
      '<table><thead><tr><th align="left">Poste</th><th align="right">Prix</th></tr></thead><tbody><tr><td align="left">Audit</td><td align="right">10</td></tr></tbody></table>'
    );
  });

  it('carries its styles on each tag, as mail apps drop the others, and no colour that a dark theme would make unreadable', () => {
    const html = markdownBody('# T\n\nx\n\n- a\n\n1. b\n\n> c\n\n| d |\n|---|\n| e |\n\n```\nf\n```\n\n---');
    for (const tag of ['h1', 'p', 'ul', 'ol', 'li', 'blockquote', 'table', 'th', 'td', 'pre', 'hr']) expect(html, tag).toMatch(new RegExp(`<${tag} style="[^"]+"`));
    expect(html).not.toMatch(/[^-]color:|background/);
  });

  // The user approves the text: the HTML says the same, neither less nor more
  it.each([
    ['a product', 'Total : 5*3*2 = 30, soit 10*3 ou 2**5 + 3**2 (*HT 5*3, note*).'],
    ['a Windows path', 'Le fichier est dans \\\\serveur\\_commun\\-a\\(b) ou C:\\temp\\_b.'],
    ['a line of dashes under another', 'Cordialement,\n--\nAlice'],
    ['an indented line', 'Adresse :\n\n    37 rue X\n    Paris'],
    ['a reference and its address', 'Voir [1].\n\n[1]: https://example.com/a'],
    ['names with underscores', 'Le champ user_time_zone et __init__.py.'],
    ['about', 'Entre ~10 et ~20 jours'],
    ['a tag', 'Écris <b>gras</b> ou <script>alert(1)</script>\n<div hidden>\ncaché\n</div>\n<!-- note -->'],
    ['an entity', 'AT&amp;T, &#8203;, &lt;b&gt; & co'],
    ['a year that starts a line', 'Bilan :\n2026 a été bon.'],
    ['a text after the marks of a block', '```Total : 42 €\nHT\n```'],
    ['a phone number that starts a line', '+33(0)1 23 45 67 89\n#12, 3e étage'],
  ])('leaves %s as it is written', (_, text) => {
    const words = (t: string) => t.replace(/\s+/g, ' ');
    expect(words(seen(markdownBody(text)))).toBe(words(text.replaceAll('```', '')).trim());
  });

  it('keeps the numbers of a list as they are written', () => {
    expect(bare(markdownBody('Points 1, 3 et 5 :\n1. un\n3. trois\n5) cinq'))).toContain('<li value="1">un</li><li value="3">trois</li>');
    expect(markdownBody('5) cinq')).toContain('value="5"');
    expect(bare(markdownBody('- [ ] à faire\n- [x] fait'))).toBe('<ul><li>☐ à faire</li><li>☑ fait</li></ul>');
  });

  it('loads nothing when the e-mail is read, and links only to what a reader can check', () => {
    expect(bare(markdownBody('![logo](https://example.com/x.png) ![](https://example.com/y.png)'))).toBe(
      '<p><a href="https://example.com/x.png">logo</a> <a href="https://example.com/y.png">https://example.com/y.png</a></p>'
    );
    expect(bare(markdownBody('[a](mailto:bob@example.com) [b](tel:+33123456789) www.example.com <https://example.com/c>'))).toBe(
      '<p><a href="mailto:bob@example.com">a</a> <a href="tel:+33123456789">b</a> <a href="http://www.example.com/">www.example.com</a> <a href="https://example.com/c">https://example.com/c</a></p>'
    );
    for (const address of ['javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', '/relative', 'vbscript:x']) {
      expect(bare(markdownBody(`[ici](${address})`)), address).toBe(`<p>ici (${address})</p>`);
    }
    expect(markdownBody('[x](https://example.com/"onmouseover="alert(1))')).not.toMatch(/"onmouseover="/);
  });

  it('undoes the escapes an assistant writes for Markdown', () => {
    expect(bare(markdownBody('\\*littéral\\*, \\[x\\], \\`y\\`\n\\# pas un titre'))).toBe('<p>*littéral*, [x], `y`<br># pas un titre</p>');
  });

  it('is empty for an empty text', () => {
    expect(markdownBody('  \n ')).toBe('');
  });
});
