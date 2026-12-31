import { describe, expect, it } from 'vitest';
import type { Identity } from '@linagora/jmap-client-ts';
import { fakeJmap, testLogger } from '../../jmap/__tests__/fake-jmap.js';
import { defaultFirst, identitiesOrNone, inOrder, signatureOf } from './identities.js';

const ORDER = 'urn:apache:james:params:jmap:mail:identity:sortorder';
const ALICE = 'alice@example.com';

const identity = (email: string, more: Partial<Identity> = {}): Identity => ({
  id: 'i1',
  name: 'Alice MARTIN',
  email,
  replyTo: null,
  bcc: null,
  textSignature: '',
  htmlSignature: '',
  mayDelete: true,
  ...more,
});

const signedWith = (htmlSignature: string, textSignature = '') => signatureOf([identity(ALICE, { htmlSignature, textSignature })], ALICE);

describe('signatureOf', () => {
  it('writes the signature set in Twake Mail as its composer shows it: a paragraph is a line', () => {
    expect(
      signedWith('<p><strong>Alice MARTIN</strong></p><p>Directrice des projets</p><p>12 rue des Lilas<br>75000 PARIS</p><p></p><p><em>Confidentiel &amp; personnel.</em></p>', 'an older one')
    ).toEqual({
      html: '<div><strong>Alice MARTIN</strong></div><div>Directrice des projets</div><div>12 rue des Lilas<br>75000 PARIS</div><div>&nbsp;</div><div><em>Confidentiel &amp; personnel.</em></div>',
      text: 'Alice MARTIN\nDirectrice des projets\n12 rue des Lilas\n75000 PARIS\n\nConfidentiel & personnel.',
    });
  });

  it('keeps the styles of one written elsewhere, and leaves out its script and style sheet', () => {
    expect(
      signedWith('<html><body><style>p{color:red}</style><p class="x" style="margin:0">Alice</p>\n<div><br></div>\n<div>Projets</div><script>alert(1)</script></body></html>')
    ).toEqual({
      html: '<div class="x" style="margin:0">Alice</div>\n<div>&nbsp;</div>\n<div>Projets</div>',
      text: 'Alice\n\nProjets',
    });
  });

  it.each([
    ['a first line without a block, as a phone writes it', 'Alice<div>Projets</div><div>PARIS</div>', 'Alice\nProjets\nPARIS'],
    ['blocks in blocks, and a line break that ends one', '<div><div>Alice<br></div><div>Projets</div></div><h3>PARIS</h3>', 'Alice\nProjets\nPARIS'],
    ['a table', '<table>\n  <tbody>\n    <tr><td><p>Alice</p></td><td>Projets</td></tr>\n    <tr><td>PARIS</td></tr>\n  </tbody>\n</table>', 'Alice\nProjets\nPARIS'],
    ['a source cut in lines', '<div>Alice\n  MARTIN,\n  projets<br />\n  PARIS</div>', 'Alice MARTIN, projets\nPARIS'],
  ])('gives its text line by line: %s', (_, html, text) => {
    expect(signedWith(html)?.text).toBe(text);
  });

  it.each([
    ['after closing words', '<p>Très cordialement,<br></p><p>--</p><p><b>Alice MARTIN</b></p><p>Projets</p>'],
    ['in the same block', '<div>Cordialement,<br>-- <br><b>Alice MARTIN</b></div><div>Projets</div>'],
    ['alone', '<p></p><p>---&nbsp;</p><p><b>Alice MARTIN</b></p><p>Projets</p>'],
  ])('starts below a delimiter of its own, which would come twice, as the closing words: %s', (_, html) => {
    expect(signedWith(html)).toEqual({ html: '<div><b>Alice MARTIN</b></div><div>Projets</div>', text: 'Alice MARTIN\nProjets' });
  });

  it('keeps the dashes that only part its lines', () => {
    expect(signedWith('<p>Alice MARTIN</p><p>--</p><p>Projets</p>')?.text).toBe('Alice MARTIN\n--\nProjets');
    expect(signedWith('<p>Alice MARTIN</p><p>Projets,</p><p>--</p><p>PARIS</p>')?.text).toBe('Alice MARTIN\nProjets,\n--\nPARIS');
    expect(signedWith('<p>Cordialement,</p><p>-- Alice</p>')?.text).toBe('Cordialement,\n-- Alice');
  });

  it('takes the text one when there is no HTML', () => {
    const expected = { html: '<div>Alice &lt;Projets&gt;<br>\nPARIS</div>', text: 'Alice <Projets>\nPARIS' };
    expect(signedWith(' ', 'Alice <Projets>\nPARIS\n')).toEqual(expected);
    expect(signedWith('', 'Cordialement,\n-- \nAlice <Projets>\nPARIS')).toEqual(expected);
  });

  it('gives none when it shows nothing; a logo alone is one', () => {
    expect(signedWith('')).toBeUndefined();
    expect(signedWith('<p> </p><p><br></p>')).toBeUndefined();
    // a server that gives no signature at all
    expect(signatureOf([{ email: ALICE } as Identity], ALICE)).toBeUndefined();
    expect(signedWith('<p><img src="https://example.com/logo.png"></p>')).toEqual({ html: '<div><img src="https://example.com/logo.png"></div>', text: '' });
  });

  it('takes the one of the address that sends, as Twake Mail does: of its first identity, signed or not', () => {
    const signed = (name: string) => ({ htmlSignature: `<p>${name}</p>` });
    const identities = [identity('Alice@example.com', signed('Alice')), identity(ALICE, signed('Alice, in short')), identity('team@example.com'), identity('team@example.com', signed('The team'))];
    expect(signatureOf(identities, 'alice@EXAMPLE.com')?.text).toBe('Alice');
    expect(signatureOf(identities, 'team@example.com')).toBeUndefined();
    expect(signatureOf(identities, 'bob@example.com')).toBeUndefined();
    // a draft without a sender: the default identity
    expect(signatureOf(identities)?.text).toBe('Alice');
    expect(signatureOf([])).toBeUndefined();
  });
});

describe('the default identity', () => {
  it('comes first, as in Twake Mail: the chosen one, else one the server made, of the account, then by name', async () => {
    const { client } = await fakeJmap({ session: { username: 'Alice@example.com' } });
    const made = { sortOrder: 100, mayDelete: false };
    const chosen = identity('chosen@example.com', { sortOrder: 0 });
    const own = identity(ALICE, made);
    const others = [identity('a-team@example.com', { ...made, name: 'A team' }), identity('b-team@example.com', { ...made, name: 'B team' })];
    const added = identity(ALICE, { sortOrder: 100, name: 'A' });
    const unknown = identity('unknown@example.com', { mayDelete: false });
    const given = [unknown, added, others[1], others[0], own, chosen];
    expect(await defaultFirst(client, given)).toEqual([chosen, own, ...others, added, unknown]);
    expect(given[0]).toBe(unknown);
    expect(await defaultFirst(client, undefined)).toEqual([]);
  });

  it('is asked only from a server that knows the order', async () => {
    expect(inOrder((await fakeJmap()).client)).toEqual({});
    const james = await fakeJmap({ session: { capabilities: { 'urn:ietf:params:jmap:core': {}, 'urn:ietf:params:jmap:mail': {}, 'urn:ietf:params:jmap:submission': {}, [ORDER]: {} } } });
    expect(inOrder(james.client)).toEqual({ extraCapabilities: [ORDER] });

    james.request.mockResolvedValueOnce({ methodResponses: [['Identity/get', { list: [identity('b@example.com', { sortOrder: 100 }), identity('a@example.com', { sortOrder: 0 })] }, 'x']] });
    expect((await identitiesOrNone(james.client, testLogger())).map(({ email }) => email)).toEqual(['a@example.com', 'b@example.com']);
    expect(james.request.mock.calls[0][1]).toContain(ORDER);
  });

  it('is missing where the account may not send: a draft is still written', async () => {
    const jmap = await fakeJmap();
    jmap.request.mockResolvedValueOnce({ methodResponses: [['error', { type: 'unknownMethod' }, 'x']] });
    expect(await identitiesOrNone(jmap.client, testLogger())).toEqual([]);
  });
});
