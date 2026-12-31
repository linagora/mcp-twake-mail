import { describe, expect, it } from 'vitest';
import type { Identity } from '@linagora/jmap-client-ts';
import { fakeJmap, testLogger } from '../../jmap/__tests__/fake-jmap.js';
import { defaultFirst, identitiesOrNone, inOrder } from './identities.js';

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
