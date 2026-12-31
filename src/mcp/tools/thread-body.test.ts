import { describe, expect, it } from 'vitest';
import { stripHtmlQuotes, stripQuotes } from './thread-body.js';

const MARKER = '[quoted text removed: includeQuotes: true or get_email gives it]';

describe('stripQuotes', () => {
  it('removes the quoted lines of a reply and the line that introduces them', () => {
    const text = 'Yes, Thursday works.\n\nOn Mon, Nov 9, 2026 at 10:00 AM Alice <alice@example.com> wrote:\n> Can we meet on Thursday?\n>\n> Alice\n';

    expect(stripQuotes(text)).toBe(`Yes, Thursday works.\n\n${MARKER}`);
  });

  it('removes a French attribution, and one a mail client wrapped on two lines', () => {
    const french = 'Oui, jeudi me va.\n\nLe lun. 9 nov. 2026 à 10:00, Alice <alice@example.com> a écrit :\n> Peut-on se voir jeudi ?';
    expect(stripQuotes(french)).toBe(`Oui, jeudi me va.\n\n${MARKER}`);

    const wrapped = 'Yes.\n\nOn Mon, Nov 9, 2026 at 10:00 AM Alice Martin <alice.martin@example.com>\nwrote:\n\n> Thursday?';
    expect(stripQuotes(wrapped)).toBe(`Yes.\n\n${MARKER}`);
  });

  it('keeps the line before a short attribution when it says something else', () => {
    const text = 'Le projet avance bien.\nBob a écrit :\n> Où en est le projet ?';
    expect(stripQuotes(text)).toBe(`Le projet avance bien.\n${MARKER}`);

    // it starts as an attribution does, with a date, but gives no time nor address
    const dated = 'Le 3 mars, on a livré 2 lots.\nBob a écrit :\n> Et les autres ?';
    expect(stripQuotes(dated)).toBe(`Le 3 mars, on a livré 2 lots.\n${MARKER}`);
  });

  it('keeps the answers between quoted blocks, each block after the first a short marker', () => {
    const text = [
      'On Mon, Nov 9, 2026 at 10:00 AM Alice <alice@example.com> wrote:',
      '> Can you come on Thursday?',
      '>> Bob wrote: the room is booked.',
      '',
      '> It is on the third floor.',
      '',
      'Yes, at 10.',
      '',
      '  > And bring the slides?',
      'Sure.',
    ].join('\n');

    expect(stripQuotes(text)).toBe(`${MARKER}\n\nYes, at 10.\n\n[quoted text removed]\nSure.`);
  });

  it('cuts what follows an Outlook separator or the headers Outlook puts above the original', () => {
    const replies = [
      'See you then.\n\n-----Original Message-----\nFrom: Alice\nSent: Monday\nSubject: Meeting\n\nCan we meet?',
      "À jeudi.\n\n-----Message d'origine-----\nDe : Alice\nEnvoyé : lundi\nObjet : Réunion\n\nOn se voit ?",
      'See you then.\n\n________________________________\nFrom: Alice <alice@example.com>\nSent: Monday, November 9, 2026 10:00\nTo: Bob\n\nCan we meet?',
      'À jeudi.\n\nDe : Alice <alice@example.com>\nEnvoyé : lundi 9 novembre 2026 10:00\nÀ : Bob\n\nOn se voit ?',
    ];
    for (const text of replies) {
      expect(stripQuotes(text), text).toBe(`${text.split('\n\n')[0]}\n\n${MARKER}`);
    }
  });

  it('cuts what follows an attribution when the original comes after it without ">"', () => {
    const replies = [
      'Merci, c\'est noté.\n\nLe 10 déc. 2026 à 17:48, Laurent <laurent@example.com> a écrit :\nBonjour,\nVoici le tableau.\n\nLe 4 déc. 2026 à 08:08, Bob <bob@example.com> a écrit :\nPremier jet.',
      // the original on the line of its attribution
      'Merci, c\'est noté.\n\nLe 10 déc. 2026 à 18:41, Laurent <laurent@example.com> a écrit : Bonjour, voici le tableau.\nÀ bientôt',
      'Thanks.\n\nOn 9 Nov 2026, at 10:00, Alice <alice@example.com> wrote:\n\nCan we meet?',
    ];
    for (const text of replies) {
      expect(stripQuotes(text), text).toBe(`${text.split('\n\n')[0]}\n\n${MARKER}`);
    }
  });

  it('keeps a line that only starts like an Outlook header', () => {
    const text = 'From: my side, all is ready.\nSee you on Thursday.';

    expect(stripQuotes(text)).toBe(text);
  });

  it('leaves a text without quotes as it is', () => {
    const text = 'Hello,\n\nThe meeting is moved to 3 pm: 2 > 1.\n';

    expect(stripQuotes(text)).toBe(text);
  });
});

describe('stripHtmlQuotes', () => {
  it('removes each blockquote, the ones nested in it with it', () => {
    const html = '<p>Yes.</p><blockquote type="cite"><p>Thursday?</p><blockquote><p>Room booked</p></blockquote><p>Alice</p></blockquote><p>Bob</p>';

    expect(stripHtmlQuotes(html)).toBe(`<p>Yes.</p>${MARKER}<p>Bob</p>`);
  });

  it('removes the quote Gmail writes, and the one Twake Mail and a reply drafted here write, their attribution with them', () => {
    const gmail =
      '<div dir="ltr">Yes.</div><br><div class="gmail_quote gmail_quote_container"><div dir="ltr" class="gmail_attr">On Mon, Nov 9, 2026 Alice wrote:<br></div><blockquote class="gmail_quote"><div>Thursday?</div></blockquote></div>';
    expect(stripHtmlQuotes(gmail)).toBe(`<div dir="ltr">Yes.</div><br>${MARKER}`);

    const twakeMail =
      '<div>Oui.</div><div data-html-block="quote"><cite style="display: block;">Le 9 nov. 2026 à 10:00, Alice a écrit :</cite><blockquote><div>Jeudi ?</div></blockquote></div><div>Bob</div>';
    expect(stripHtmlQuotes(twakeMail)).toBe(`<div>Oui.</div>${MARKER}<div>Bob</div>`);

    const beforeVersion72 = '<p>Oui.</p><div class="quote"><p>Le 09/11/2026 à 10:00, Alice a écrit :</p><blockquote type="cite"><p>Jeudi ?</p></blockquote></div><p>Bob</p>';
    expect(stripHtmlQuotes(beforeVersion72)).toBe(`<p>Oui.</p>${MARKER}<p>Bob</p>`);
  });

  it('reads no tag in an HTML comment', () => {
    const opening = '<p>Yes.</p><blockquote><!-- <blockquote> --><p>Thursday?</p></blockquote><p>Bob</p>';
    expect(stripHtmlQuotes(opening)).toBe(`<p>Yes.</p>${MARKER}<p>Bob</p>`);

    const closing = '<p>Yes.</p><blockquote><p>Thursday?</p><!-- </blockquote> --></blockquote><p>Bob</p>';
    expect(stripHtmlQuotes(closing)).toBe(`<p>Yes.</p>${MARKER}<p>Bob</p>`);
  });

  it('keeps an element whose class only holds the word quote', () => {
    const html = '<div class="pull-quote-box"><p>Our motto</p></div>';

    expect(stripHtmlQuotes(html)).toBe(html);
  });
});
