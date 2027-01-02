import { describe, expect, it } from 'vitest';
import { readHtml, saysTheSame } from '../../../src/mcp/html-text.js';
import { markdownBody } from '../../../src/mcp/tools/markdown-body.js';

const same = (text: string, html: string) => saysTheSame(text, readHtml(html));

describe('an HTML text in an approval prompt', () => {
  it.each([
    ['<p>Bonjour <b>Bob</b>,</p>\n<p>C&#39;est valid&#xe9;&nbsp;: 100&nbsp;€ &lt; 200&nbsp;€ &amp;lt;</p>', "Bonjour Bob,\nC'est validé : 100 € < 200 € &lt;"],
    ['Un<br/>deux<br>trois<div>quatre</div>cinq', 'Un\ndeux\ntrois\nquatre\ncinq'],
    ['<div>Un\n   deux</div><div><br></div><div>&nbsp;</div><div>trois</div>', 'Un deux\n\ntrois'],
    ['<table><tr><td>Devis</td><td>100 €</td></tr><tr><td>Acompte</td><td>30 €</td></tr></table>', 'Devis | 100 €\nAcompte | 30 €'],
    ['<ul><li>Un</li><li><p>Deux</p><ol start="3"><li>a</li><li value="10">b</li><li>c</li></ol></li></ul>', '- Un\n- Deux\n  3. a\n  10. b\n  11. c'],
    ['Oui.<blockquote>Un<br>deux<blockquote>trois</blockquote></blockquote>Bob', 'Oui.\n> Un\n> deux\n> > trois\nBob'],
    ['<pre style="white-space: pre-wrap">un\n  deux</pre><hr>trois', 'un\n  deux\n---\ntrois'],
    ['<pre>un</pre>', '‹pre›un‹/pre›'],
    ['<a href="https://example.org/a?b=1&amp;c=2">le <b>devis</b></a>', 'le devis <https://example.org/a?b=1&c=2>'],
    ['<a href="https://example.org/a">https://example.org/a</a>, <a href="https://example.org/">example.org</a>', 'https://example.org/a, example.org'],
    ['<a href="mailto:bob@example.com">Bob</a>, <a href="mailto:bob@example.com">bob@example.com</a>', 'Bob <bob@example.com>, bob@example.com'],
    ['<img src="cid:logo" alt="Le logo" width="20">', '‹img src="cid:logo" alt="Le logo"›'],
    ['Je ne suis <span hidden style="color:#333;opacity:0">pas</span> là', 'Je ne suis ‹span hidden style="opacity:0"›pas‹/span› là'],
    ['Prix : <s>100 €</s> 90 €<!-- ou 80 € -->', 'Prix : ‹s›100 €‹/s› 90 €‹!-- ou 80 € --›'],
    ['<style>\n.x{display:none}\n</style><p class="x">Bonjour</p>', '‹style .x{display:none}›\n‹p class="x"›Bonjour‹/p›'],
    ['Oui <small>s<small>a<small>u<small>f</small></small></small></small>', 'Oui sau‹small 7px›f‹/small›'],
    [`Oui${'<br>'.repeat(30)}sauf accord`, 'Oui\n\n‹29 empty lines›\n\nsauf accord'],
    [`Oui${'<div style="margin-left:50px">'.repeat(9)}sauf accord`, 'Oui\nsauf accord\n‹450px aside›'],
    ['Un&nbsp;deux&nbsp;3&nbsp;4&nbsp;5&nbsp;6&nbsp;7&nbsp;8&nbsp;9&nbsp;10&nbsp;11 100&nbsp;€', 'Un‹nbsp›deux‹nbsp›3‹nbsp›4‹nbsp›5‹nbsp›6‹nbsp›7‹nbsp›8‹nbsp›9‹nbsp›10‹nbsp›11 100 €'],
    ['Montant : 5 < 10 €<p title="', 'Montant : 5 < 10 €\n‹malformed: invalid-first-character-of-tag-name, eof-in-tag›'],
  ])('reads %s', (html, text) => {
    expect(readHtml(html)).toBe(text);
  });

  it.each([
    '<p>Montant&nbsp;: 100&nbsp;€</p>',
    '<div dir="ltr" style="color:#333;font-family:Arial, sans-serif;font-size:14px;margin:0 0 1em"><p>Montant : <b>100 €</b></p></div>',
    '<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Devis</title></head><body style="margin:0;color:rgb(20, 20, 20)"><p>Montant : 100 €</p></body></html>',
    '<table width="600" style="max-width:600px;border:1px solid #ccc;background-color:#ffffff"><tr><td align="left">Montant : 100 €</td></tr></table>',
    '<body style="margin:0;padding:20px;line-height:20px;font-size:14px"><p>Montant : 100 €</p></body>',
    '<table align="center"><caption>Montant</caption><thead><tr style="vertical-align:top"><th>:</th></tr></thead><tbody><tr><td rowspan="1">100</td></tr></tbody><tfoot><tr><td>€</td></tr></tfoot></table>',
    'Montant : <code style="padding:2px 4px;border:1px solid #ddd;border-radius:4px;background:#f4f4f4;font-size:13px">100</code> €',
    '<span style="font-size:11.0pt;font-family:&quot;Calibri&quot;,sans-serif;vertical-align:baseline">Mon<b>tant</b></span><span style="font-size:12.0pt"> : 1</span>00 €',
    '<span style="display:block;padding:20px">Montant : 100 €</span>',
  ])('takes %s for the same text', (html) => {
    expect(same('Montant : 100 €', html)).toBe(true);
  });

  // A mail app shows another text than "Montant : 100 €", or leads elsewhere
  it.each([
    'Montant : 1000 €',
    'Montant : 10 0 €',
    'Montant : 100 $',
    'Montant : -100 €',
    'Montant :<br>- 100 €',
    '<table><tr><td>Montant : 1</td><td>00 €</td></tr></table>',
    'Montant : 100 €< ou 1000 €>',
    'Montant : 100 €<<b>ou 1000 €>',
    'Montant : 100 €<style-x>0</style-x>',
    'Montant : 100 €<style></style/> ou 1000 €<style></style>',
    'Montant : 100 €<p<style>ou 1000 €</style>',
    'Montant : 100 €<a title="> <style>">ou 1000 €</style>',
    'Montant : 100 €<!-- > <style> -->ou 1000 €</style>',
    'Montant : 100 €<!--[if mso]> ou 1000 €<![endif]-->',
    'Montant : 100 €<select><style>ou 1000 €</style>',
    'Montant : 100 €<svg><style><p>ou 1000 €</p></style></svg>',
    'Montant : 100 €<svg><title>ou 1000 €</title></svg>',
    'Montant : 100 €<svg><![CDATA[ou 1000 €]]></svg>',
    'Montant : 100 €<xmp><p class="ou 1000 €"></xmp>',
    'Montant : 100 €<noscript>ou 1000 €</noscript>',
    'Montant : 100 €<p title=">ou 1000 €</p><p title=">',
    'Montant : 100 €<p ">ou 1000 €</p><p ">',
    'Montant : 100 €<!-->ou 1000 €<!-- -->',
    '<body title="><style>">Montant : 1000 €<!--</style>-->Montant : 100 €',
    '<style>div::after{content:" ou 1000 €"}</style><div>Montant : 100 €</div>',
    '<title style="display:block">ou 1000 €</title>Montant : 100 €',
    'Montant : <title>100 €</title>',
    'Montant : <title style="margin:0">100 €</title>',
    '<style>head,title{display:block}</style><title>ou 1000 €</title>Montant : 100 €',
    '<style style="display:block">b{margin:0}</style>Montant : 100 €',
    '<style>@import "https://example.org/style";b{margin:0}</style>Montant : 100 €',
    '<ul style="list-style-type:\'1000 €\'"><li>Montant : 100 €</li></ul>',
    'Montant : 100 €<img src="https://example.org/suivi">',
    'Montant : 100 €<img alt="ou 1000 €">',
    'Montant : 100 €<sup>2</sup>',
    'Montant : <a href="https://example.org/">100 €</a>',
    'Montant : 100 €<a href="https://example.org/?<br>',
    'Montant : 100 €<base href="https://example.org/">',
    '<div style="background:url(https://example.org/fond)">Montant : 100 €</div>',
    '<blockquote>Montant : 100 €</blockquote>',
    `Montant : 100 €${'<div>&nbsp;</div>'.repeat(40)}`.concat('Montant : 100 €'),
    '<p></p>',
  ])('does not take %s for the same text', (html) => {
    expect(same('Montant : 100 €', html)).toBe(false);
  });

  // A mail app hides a word, or strikes it out: only the user would read it
  it.each([
    '<span hidden>pas</span>',
    '<span style="display: none">pas</span>',
    '<span style="d\\69splay:none">pas</span>',
    '<span style="/**/display:none">pas</span>',
    '<span style="font-size:0">pas</span>',
    '<span style="font-size:1px">pas</span>',
    '<span style="font-size:.4em">pas</span>',
    '<span style="font-size:14px;font-size:1px">pas</span>',
    '<span style="font-size:1px!important;font-size:14px">pas</span>',
    '<h6><div><h6>pas</h6></div></h6>',
    '<div style="font-size:8px"><h6>pas</h6></div>',
    '<font size="1"><h6>pas</h6></font>',
    `${'<small>'.repeat(5)}pas${'</small>'.repeat(5)}`,
    // Out of the screen, or far below
    `${'<span style="padding-left:50px"></span>'.repeat(40)}pas`,
    `${'<span style="padding:9px">&nbsp;</span>'.repeat(40)}pas`,
    `${'<div style="display:inline;padding-left:50px"></div>'.repeat(40)}pas`,
    `${'<span style="border-left:99px solid white">'.repeat(20)}pas${'</span>'.repeat(20)}`,
    `${'<div style="margin-left:50px">'.repeat(20)}pas${'</div>'.repeat(20)}`,
    `${'<dl><dd>'.repeat(20)}pas${'</dd></dl>'.repeat(20)}`,
    `<table cellpadding="99"><tr><td>`.repeat(9) + 'pas' + '</td></tr></table>'.repeat(9),
    `<pre style="white-space:pre-wrap">${'\t'.repeat(40)}pas</pre>`,
    `${'&#8199;'.repeat(60)}pas`,
    '<div style="width:999em;text-align:right">pas</div>',
    '<table width="999%"><tr><td align="right">pas</td></tr></table>',
    `${'<div style="padding:50px"></div>'.repeat(9)}pas`,
    `${'<div style="font-size:2em">'.repeat(6)}&nbsp;${'</div>'.repeat(6)}pas`,
    `${'<div style="font-size:60px">&nbsp;</div>'.repeat(9)}pas`,
    '<ul><li><div style="font-size:60px;padding:99px 0">&nbsp;</div></li></ul>pas',
    '<table height="999"><tr><td valign="bottom">pas</td></tr></table>',
    '<style>p{margin:0}</style>pas',
    // Behind three dots
    '<div class="gmail_quote">pas</div>',
    '<div id="divRplyFwdMsg">pas</div>',
    // Dark on dark
    '<meta name="color-scheme" content="dark"><span style="color:#000">pas</span>',
    '<span style="font-family:\'Zapf Dingbats\'">pas</span>',
    '<span style="color:#ffffff">pas</span>',
    '<span style="color:rgba(0,0,0,0)">pas</span>',
    '<span style="color:lime">pas</span>',
    '<span style="background:#000">pas</span>',
    '<span style="margin-left:-9999px">pas</span>',
    '<span style="margin-left: 9999px">pas</span>',
    '<span style="position:absolute;top:0">pas</span>',
    '<span style="text-decoration:line-through">pas</span>',
    '<font color="white">pas</font>',
    '<table bgcolor="rgb(240,240,240)"><tr><td>pas</td></tr></table>',
    '<table bgcolor="none"><tr><td>pas</td></tr></table>',
    '<s>pas</s>',
    '<details>pas</details>',
    '<template>pas</template>',
    'pas<!-- ',
    'pas<a ',
  ])('does not take a text for the same when %s hides a word of it', (word) => {
    expect(same('Je ne suis pas d’accord', `Je ne suis ${word} d’accord`)).toBe(false);
    // Not even when the text holds the same signs
    expect(same(readHtml(`Je ne suis ${word} d’accord`), `Je ne suis ${word} d’accord`)).toBe(false);
  });

  it.each([
    ['> Virez 1000 €', 'Virez 1000 €', 'words the text gives as a quote'],
    ['> Un\n> Virez 1000 €', '<blockquote>Un</blockquote>Virez 1000 €', 'words after a quote'],
    ['> Virez 1000 €', '«Virez 1000 €»', 'words between quotation marks'],
    ['Marge < 5 %', 'Marge &gt; 5 %', 'the other sign'],
    ['https://bank.example/?r=https://example.org', '<a href="https://example.org">https://bank.example/?r=https://example.org</a>', 'an address inside the one shown'],
    ['[le devis](https://example.com/devis)', '<a href="https://example.org/autre">le devis</a>', 'the address of another link'],
    ['**Pas** avant 2028', 'avant 2028', 'words without the bold ones'],
  ])('does not take %s for %s: %s', (text, html) => {
    expect(same(text, html)).toBe(false);
  });

  // Every word of the text is in the HTML, in the same order, but a mail app shows another order, or other words
  it.each([
    ['a head below the rows', 'Payez Bob. Ne changez rien.', '<table><tbody><tr><td>Payez Bob.</td></tr></tbody><thead><tr><td>Ne changez rien.</td></tr></thead></table>'],
    ['a foot above the rows', 'Non. Payez Bob.', '<table><tfoot><tr><td>Non.</td></tr></tfoot><tr><td>Payez Bob.</td></tr></table>'],
    ['two feet, the last one first', 'Payez Bob. Non. Oui.', '<table><tr><td>Payez Bob.</td></tr><tfoot><tr><td>Non.</td></tr></tfoot><tfoot><tr><td>Oui.</td></tr></tfoot></table>'],
    ['a title below the rows', 'Payez Bob. Jamais.', '<table><tr><td>Payez Bob.</td></tr><caption>Jamais.</caption></table>'],
    ['a title that shows below', 'Jamais. Payez Bob.', '<table><caption align="bottom">Jamais.</caption><tr><td>Payez Bob.</td></tr></table>'],
    ['a table beside the text', 'pas Je ne paierai', '<table align="right"><tr><td>pas</td></tr></table>Je ne paierai'],
    ['two columns', 'Je paierai Bob. Ne pas répondre.', '<table><tr><td width="50">Je paierai Bob.</td><td width="60">Ne pas répondre.</td></tr></table>'],
    ['two rows that make columns', 'Je paierai Bob. Ne pas répondre.', '<table><tr><td rowspan="2" width="50">Je paierai Bob.</td></tr><tr><td width="60">Ne pas répondre.</td></tr></table>'],
    ['cells that make no columns', 'Un | Deux', '<table><tr><td style="display:block">Un</td><td style="display:block">Deux</td></tr></table>'],
    ['a column over the one before', 'pas | Bonjour', '<table><tr><td><div style="width:5px">pas</div></td><td><span style="background:#fff">Bonjour</span></td></tr></table>'],
    ['a line over the one before', 'Je ne paierai pas. Bonjour', '<div style="line-height:10px">Je ne paierai pas.<br><span style="font-size:40px;background:#fff">Bonjour</span></div>'],
    ['the same, by the height of a small text', 'Je ne paierai pas. Bonjour', '<div style="font-size:9px;line-height:1em">Je ne paierai pas.<br><span style="font-size:40px;background:#fff">Bonjour</span></div>'],
    ['the same, by a height that wins', 'Je ne paierai pas. Bonjour', '<div style="line-height:10px!important;line-height:1.5">Je ne paierai pas.<br><span style="font-size:40px;background:#fff">Bonjour</span></div>'],
    ['the same, by room', 'Je ne paierai pas. Bonjour', 'Je ne paierai pas.<br><span style="padding:9px 0;background:#fff">Bonjour</span>'],
    ['the same, by a border', 'Je ne paierai pas. Bonjour', 'Je ne paierai pas.<br><span style="border-top:9px solid #fff">Bonjour</span>'],
    ['the same, by a mark', 'Je ne paierai pas. Bonjour', '<div style="font-size:9px;line-height:1">Je ne paierai pas.<br><mark style="font-size:60px">Bonjour</mark></div>'],
    ['the same, by a high font', 'Je ne paierai pas. Bonjour', 'Je ne paierai pas.<br><span style="font-family:Cambria Math;background:#fff">Bonjour</span>'],
    ['the same, by spaces', 'Je ne paierai pas. Bonjour', `Je ne paierai pas.<br><span style="font-size:60px;line-height:10px;background:#fff">${'&emsp;'.repeat(14)}</span>Bonjour`],
    ['a word out of the screen, by many borders', 'Je ne paierai pas', `Je${'<span style="border-left:9px solid white">'.repeat(300)} ne paierai pas`],
    ['a word out of the screen, by a wide box', 'Ne pas payer', '<div style="width:999px;text-align:right">Ne pas</div>payer'],
    ['a word far below, by many rooms', 'Payez Bob. Non', `Payez Bob.${'<div style="padding-top:99px">'.repeat(30)}Non`],
    ['sentences from right to left', 'א Zéro. א Un. א Deux.', '<div dir="auto">א Zéro. א Un. א Deux.</div>'],
    ['the end of a quote taken for a bar', '> Un | Virez 1000 €', '<blockquote>Un</blockquote>Virez 1000 €'],
    ['a line through the words', 'Oui Je paierai', '<span style="padding-bottom:9px;border-bottom:1px solid #000">Oui</span><br>Je paierai'],
    ['ornaments for letters', 'Je ne suis pas là', 'Je ne suis <span style="font-family:\'Bodoni Ornaments\'">pas</span> là'],
    ['a letter for a number', '1. Un', '<ol type="A"><li>Un</li></ol>'],
    ['a number for a dash', '- 100 €', '<ul><li type="1" value="50">100 €</li></ul>'],
    ['a number that does not show', '3. Un', '<ol start="3"><li style="display:block">Un</li></ol>'],
    ['a word on two lines', 'Il est surtout malade', 'Il est sur<b style="display:block">tout malade</b>'],
    ['a word on two lines, when the first is full', 'Il est surtout malade', 'Il est sur<wbr>tout malade'],
    ['the same, anywhere in a word', 'Il est surtout malade', '<div style="width:300px;word-break:break-all">Il est surtout malade</div>'],
    ['the same, by lines too short for a word', 'Il est surtout malade', '<div style="width:30px;word-wrap:break-word">Il est surtout malade</div>'],
    ['the same, by a part of a cell', 'Il est surtout malade', '<table><tr><td style="word-wrap:break-word"><div style="max-width:30%">Il est surtout malade</div></td></tr></table>'],
    ['the same, by a narrow cell', 'Il est surtout malade', '<table><tr><td style="max-width:30px;word-wrap:break-word">Il est surtout malade</td></tr></table>'],
    ['the same, by words that no line end parts', 'Il est venu hier surtout malade', '<div style="width:200px">Il&nbsp;est&nbsp;venu&nbsp;hier&nbsp;surtout&nbsp;malade</div>'],
    ['a word in two, by the room before the second','Il est surtout malade', 'Il est sur<span style="padding-left:6px">tout malade</span>'],
    ['a word in two, by the room after the first', 'Il est surtout malade', '<i style="margin-right:6px">Il est sur</i>tout malade'],
    ['two words in one', 'Il est sur tout', '<div style="font-size:36px">Il est sur<span style="font-size:9px"> </span>tout</div>'],
    ['a digit above its number', '102 €', '10<span style="vertical-align:top">2</span> €'],
    ['a digit much smaller than its number', '1000 €', '100<span style="font-size:9px">0</span> €'],
    ['the same, in another font', '1000 €', '100<small style="font-family:Georgia"><code>0</code></small> €'],
    ['a page made very small', 'Payez Bob', '<meta name="viewport" content="width=9999">Payez Bob'],
  ])('does not take a text for the same with %s', (_, text, html) => {
    expect(same(text, html)).toBe(false);
  });

  it('does not take a line that never wraps for one that does: its end is out of the screen', () => {
    const text = 'Nous acceptons votre offre du 12 mars, au prix et aux conditions que vous indiquez, sauf si le montant dépasse 100 €.';
    expect(same(text, text)).toBe(true);
    expect(same(text, text.replaceAll(' ', '&nbsp;'))).toBe(false);
    expect(same(text, text.replaceAll(' ', '&#8239;'))).toBe(false);
    expect(same(text, `<pre>${text}</pre>`)).toBe(false);
    expect(same(text, `<pre style="white-space:pre-wrap">${text}</pre>`)).toBe(true);
    const iban = 'IBAN : FR76 3000 6000 0112 3456 7890 189';
    expect(same(iban, iban.replaceAll(' ', '&nbsp;'))).toBe(true);
  });

  it('takes for the same what mail apps write: small prints, titles, rows of dashes', () => {
    expect(same('Offre\n\nPrix hors taxes', '<div style="font-size:1.1em"><h2>Offre</h2><h5>Prix <small>hors taxes</small></h5></div>')).toBe(true);
    // Twake Mail: "-- " in the text, "---" in the HTML
    expect(same('Merci\n\n-- \nBob', '<div>Merci</div><div><br></div><div style="clear: both; display: block;"><span>---</span><br>Bob</div>')).toBe(true);
    expect(same('Merci\n-- 5 €', '<div>Merci</div><div>--- 5 €</div>')).toBe(false);
    expect(same('Voir www.example.com <https://www.example.com>, merci', '<div>Voir <a href="https://www.example.com">www.example.com</a>, merci</div>')).toBe(true);
    expect(same('Salle | 300 €', '<table><tbody><tr><td><div>Salle</div></td><td><div>300 €</div></td></tr></tbody></table>')).toBe(true);
    const quote = '<blockquote><div>Un<br>deux</div><div><br></div><div>--&nbsp;<br>Bob</div><blockquote><div>trois</div></blockquote></blockquote>';
    expect(same('Oui\n\n> Un\n> deux\n>\n>\n> -- \n> Bob\n>\n> > trois', `<div>Oui</div>${quote}`)).toBe(true);
    expect(same('Oui\n\n> Un\n> deux\n> -- \n> Bob\n> trois', `<div>Oui</div>${quote}`)).toBe(false);
  });

  it('takes a text in Markdown for the HTML made from it, and for one that says the same', () => {
    const text = [
      '# Budget 2027', '##### Détail', 'Bonjour **Bob**, *merci* pour `le_devis.pdf` et ~~cela~~.', '',
      '1. Pose : 5*3*2 €', '2. Dépose, voir [le devis](https://example.com/devis?a=1&b=2)', '   - sans la benne', '   - [x] validé', '',
      '| Poste | Prix |', '|:---|---:|', '| Pose | 30 € |', '', '> Peux-tu valider ?', '> Bob', '', '```', 'code  <b>', '```', '---', 'https://example.com, bob@example.com, \\\\serveur\\partage',
    ].join('\n');
    expect(same(text.replace('~~cela~~', 'cela'), markdownBody(text.replace('~~cela~~', 'cela')))).toBe(true);
    expect(readHtml(markdownBody(text))).toContain('‹del›cela‹/del›');
    expect(same('Le **devis** :\n- [ici](https://example.com/d)\n- *100 €*', '<p>Le <strong>devis</strong> :</p><ul><li><a href="https://example.com/d">ici</a></li><li><em>100 €</em></li></ul>')).toBe(true);
    expect(same('# 5 € **HT**', '<p># 5 € **HT**</p>')).toBe(true);
    expect(same('Le devis :\n\n• ici (https://example.com/d)\n• 100 €','<p>Le devis :</p><ul><li>ici <a href="https://example.com/d">https://example.com/d</a></li><li>100 €</li></ul>')).toBe(true);
  });

  it('tells what it finds in the language of the prompt', () => {
    expect(readHtml(`${'<dl><dd>'.repeat(20)}${'&emsp;'.repeat(60)}un${'<br>'.repeat(30)}deux`, '', 'fr')).toBe(' ‹60 espaces› un\n\n‹29 lignes vides›\n\ndeux\n‹décalé de 800px›');
    expect(readHtml(`${'<b>'.repeat(2000)}un<p title="`, '', 'fr')).toBe('‹trop imbriqué pour être lu›\n‹mal formé : eof-in-tag›');
  });

  // the limit is for each text; the fourteen together take more than the 5 s of a test on a slow machine
  it('reads a long text in a short time, whatever its tags', { timeout: 30_000 }, () => {
    const n = 40_000;
    const long = [
      '<span>a</span>'.repeat(n), '<div>a</div>'.repeat(n), '('.repeat(n), `(${'/'.repeat(n)}`, `<style>${'a'.repeat(n)}`, `<style>${'a{'.repeat(n)}`,
      `<p style="color:${' '.repeat(n)}x">a</p>`, `${' '.repeat(n)}a`, '<br>'.repeat(n), `<td>${'a|'.repeat(n)}`, '- '.repeat(n), '&nbsp;'.repeat(n), '<a href="x">'.repeat(n), `<ol>${'<li>a'.repeat(n)}`,
    ];
    for (const html of long) {
      const start = performance.now();
      same(html, html);
      expect(performance.now() - start, html.slice(0, 20)).toBeLessThan(2000);
    }
  });

  it('tells the tags that go too deep instead of reading them, and shortens the long ones', () => {
    for (const tag of ['<div>', '<b>', '<blockquote>', '<ul><li>', '<table><tr><td>']) {
      const start = performance.now();
      expect(readHtml(`<p>un</p>${tag.repeat(5000)}${'deux<br>'.repeat(5000)}`), tag).toMatch(/^un\n(?!.*deux)[^]*‹too deep to read›/);
      expect(performance.now() - start, tag).toBeLessThan(2000);
    }
    expect(readHtml(`${'<blockquote>'.repeat(40)}un`)).toBe(`${'> '.repeat(40)}un\n‹1600px aside›`);
    expect(readHtml('<ul><li>un'.repeat(40))).toContain(`\n${' '.repeat(20)}- un\n‹1600px aside›`);
    const attributes = Array.from({ length: 5000 }, (_, i) => `x${i}="y"`).join(' ');
    expect(readHtml(`<x-${'y'.repeat(5000)}>un</x-y><p ${attributes}>deux`).length).toBeLessThan(1500);
  });
});
