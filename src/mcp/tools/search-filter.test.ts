import { describe, expect, it } from 'vitest';
import { buildSearchFilter, subjectMatches, utcDate } from './search-filter.js';

describe('subjectMatches', () => {
  it('drops a subject where a server that splits P16 found only its digits', () => {
    for (const subject of ['PR #163', 'Issue #16', 'Facture 1016001901']) {
      expect(subjectMatches(subject, 'P16'), subject).toBe(false);
    }
    expect(subjectMatches('[p16] Kickoff', 'P16')).toBe(true);
  });

  it('ignores accents, on both sides', () => {
    expect(subjectMatches('Réunion du lundi', 'reunion')).toBe(true);
    expect(subjectMatches('Reunion du lundi', 'Réunion')).toBe(true);
  });

  it('needs every word, in any order and not side by side', () => {
    expect(subjectMatches('Les Rencontres annuelles 2026', 'rencontres annuelles')).toBe(true);
    expect(subjectMatches('Annuelles : les rencontres', 'Rencontres  annuelles')).toBe(true);
    expect(subjectMatches('Rencontres régionales', 'Rencontres annuelles')).toBe(false);
  });

  it('reads a phrase between quotes as one word, the quotes left out', () => {
    expect(subjectMatches('Comité de pilotage OSSA', '"comité de pilotage" OSSA')).toBe(true);
    expect(subjectMatches('Pilotage : comité OSSA', '"comité de pilotage" OSSA')).toBe(false);
    expect(subjectMatches('Budget de l\'équipe', '\'budget de\'')).toBe(true);
    expect(subjectMatches('Le "plan" B', '"\\"plan\\" B"')).toBe(true);
    // outside quotes, an escaped quote opens no phrase
    expect(subjectMatches('Le "plan" B', '\\"plan\\"')).toBe(true);
  });

  it('keeps a subject typed otherwise: curly apostrophes, œ, runs of spaces, quotes around a word', () => {
    expect(subjectMatches('Point sur l’équipe', "l'équipe")).toBe(true);
    expect(subjectMatches('Meilleurs vœux 2027', 'voeux')).toBe(true);
    expect(subjectMatches('Comité  de\u00A0pilotage', '"comité de pilotage"')).toBe(true);
    expect(subjectMatches('Comité de pilotage', '“comité pilotage”')).toBe(true);
  });

  it('reads punctuation as a space, so that it drops no subject the server rightly matched', () => {
    expect(subjectMatches('P16 Kickoff', '[P16]')).toBe(true);
    expect(subjectMatches('RE : budget 2027', 'Re: budget')).toBe(true);
    expect(subjectMatches('Logs in C:\\Temp', 'C:\\Temp')).toBe(true);
    expect(subjectMatches('[P16] Kickoff', '"P16 "')).toBe(true);
    expect(subjectMatches('PR #163', '[P16]')).toBe(false);
  });
});

describe('utcDate', () => {
  it('turns a day, a time with an offset or with milliseconds into a UTCDate', () => {
    expect(utcDate('2026-11-10', 'after')).toBe('2026-11-10T00:00:00Z');
    expect(utcDate('2026-11-10T13:00:00+01:00', 'after')).toBe('2026-11-10T12:00:00Z');
    expect(utcDate('2026-11-10T13:00:00.250Z', 'before')).toBe('2026-11-10T13:00:00Z');
  });

  it('reads a time without an offset as UTC, like a date alone', () => {
    expect(utcDate('2026-11-10T13:00', 'after')).toBe('2026-11-10T13:00:00Z');
    expect(utcDate('2026-11-10T13:00:05', 'after')).toBe('2026-11-10T13:00:05Z');
  });

  it('refuses dates that are not ISO 8601 instead of guessing them', () => {
    for (const bad of ['10/11/2026', '2026-02-30', '1', '2026-11-10 13:00', 'November 10, 2026', '2026-13-01']) {
      expect(() => utcDate(bad, 'after'), bad).toThrow(/is not a date/);
    }
  });

  it('rejects what it cannot read, naming the field and the expected form', () => {
    expect(() => utcDate('mardi', 'after')).toThrow(/after: "mardi" is not a date.*2026-11-10/);
  });
});

describe('buildSearchFilter', () => {
  const anyOf = (who: string) => ({ operator: 'OR', conditions: [{ from: who }, { to: who }, { cc: who }, { bcc: who }] });

  it('matches a participant in from, to, cc or bcc', () => {
    expect(buildSearchFilter({ participant: 'dordogne.fr' })).toEqual(anyOf('dordogne.fr'));
  });

  it('ANDs the participant with the other conditions', () => {
    expect(buildSearchFilter({ participant: 'x.fr', after: '2026-11-10', unreadOnly: true })).toEqual({
      operator: 'AND',
      conditions: [{ after: '2026-11-10T00:00:00Z', notKeyword: '$seen' }, anyOf('x.fr')],
    });
  });

  it('keeps the plain conditions as before, with cc and bcc', () => {
    expect(buildSearchFilter({ from: 'bob', cc: 'chloe', bcc: 'dan', flagged: true, mailboxId: 'mb1' })).toEqual({
      inMailbox: 'mb1',
      from: 'bob',
      cc: 'chloe',
      bcc: 'dan',
      hasKeyword: '$flagged',
    });
    expect(buildSearchFilter({})).toBeUndefined();
    expect(buildSearchFilter({ participant: '  ' })).toBeUndefined();
  });
});
