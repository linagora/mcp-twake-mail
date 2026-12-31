/**
 * The signature set in Twake Mail, for who gives no signature file: every tool that writes an e-mail adds the one of
 * the identity that sends, and the approval names it.
 */
import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { registerAllTools } from '../../../src/mcp/tools/index.js';
import { setApprover } from '../../../src/mcp/approval.js';
import { fakeJmap, testLogger } from '../../../src/jmap/__tests__/fake-jmap.js';
import type { SignatureContent } from '../../../src/signature/index.js';

const ORDER = 'urn:apache:james:params:jmap:mail:identity:sortorder';
const ALICE = 'alice.martin@example.com';

/** As the JMAP server of Twake gives them: in no order, one made by the server for each address. */
const identities = () => [
  { id: 'i-team', name: 'Projets', email: 'projets@example.com', textSignature: '', htmlSignature: '', sortOrder: 100 },
  { id: 'i-made', name: 'alice.martin', email: ALICE, textSignature: '', htmlSignature: '', sortOrder: 100 },
  { id: 'i-default', name: 'Alice MARTIN', email: ALICE, textSignature: '', htmlSignature: '<p><b>Alice MARTIN</b></p><p>Projets</p>', sortOrder: 0 },
];
const TEXT = '\n\n-- \nAlice MARTIN\nProjets';
const HTML = '<span class="tmail_signature_prefix">-- </span><br>\n<div><b>Alice MARTIN</b></div><div>Projets</div></div>';

const email = (id: string) => ({
  id,
  subject: 'Budget 2027',
  from: id === 'draft' ? [{ name: 'Alice MARTIN', email: ALICE }] : [{ name: 'Bob DURAND', email: 'bob.durand@example.com' }],
  to: [{ email: id === 'draft' ? 'bob.durand@example.com' : ALICE }],
  receivedAt: '2026-10-30T13:02:00Z',
  messageId: [`${id}@example.com`],
  mailboxIds: { 'mb-drafts': true },
  keywords: id.startsWith('draft') ? { $draft: true } : {},
  textBody: [{ partId: '1', type: 'text/plain' }],
  htmlBody: [{ partId: '1', type: 'text/plain' }],
  bodyValues: { 1: { value: id === 'draft' ? `Voici.${TEXT}` : 'Peux-tu valider ?' } },
  attachments: [],
});

async function connect(signatureContent?: SignatureContent) {
  const jmap = await fakeJmap({
    session: { capabilities: { 'urn:ietf:params:jmap:core': {}, 'urn:ietf:params:jmap:mail': {}, 'urn:ietf:params:jmap:submission': {}, [ORDER]: {} } },
  });
  const state = { identities: identities(), read: 0, created: [] as any[] };
  jmap.request.mockImplementation(async (calls, using) => ({
    methodResponses: calls.map(([method, args, id]: [string, any, string]) => {
      if (method === 'Identity/get') {
        state.read += 1;
        // James leaves the order out unless it is asked
        return [method, { list: state.identities.map(({ sortOrder, ...rest }) => (using.includes(ORDER) ? { ...rest, sortOrder } : rest)) }, id];
      }
      if (method === 'Mailbox/get') return [method, { list: [{ id: 'mb-drafts', name: 'Drafts', role: 'drafts' }, { id: 'mb-sent', name: 'Sent', role: 'sent' }] }, id];
      if (method === 'Email/get') return [method, { list: args.ids.map(email) }, id];
      state.created.push(...Object.values(args.create ?? {}));
      return [method, { created: Object.fromEntries(Object.keys(args.create ?? {}).map((key) => [key, { id: `new-${key}`, threadId: 't1' }])) }, id];
    }),
  }));
  const server = new McpServer({ name: 't', version: '0' });
  setApprover(server, { mode: 'elicit', language: 'fr', timeoutMs: 2000, as: ALICE, timeZone: 'Europe/Paris' });
  registerAllTools(server, jmap.client, testLogger(), { signatureContent });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const prompts: string[] = [];
  const client = new Client({ name: 'c', version: '0' }, { capabilities: { elicitation: { form: {} } } });
  client.setRequestHandler(ElicitRequestSchema, async (request) => {
    prompts.push(request.params.message);
    return { action: 'accept', content: {} };
  });
  await Promise.all([server.connect(a), client.connect(b)]);
  /** Calls a tool, and gives the e-mail it wrote and what the user was shown. */
  const write = async (name: string, args: Record<string, unknown>) => {
    state.created = [];
    const result: any = await client.callTool({ name, arguments: args });
    expect(result.isError ?? false, result.content[0].text).toBe(false);
    const [written, submission] = state.created;
    return { text: written?.bodyValues?.text?.value as string, html: written?.bodyValues?.html?.value as string, from: written?.from, submission, prompt: prompts.at(-1)! };
  };
  return { write, state };
}

const NEW = { to: ['bob.durand@example.com'], subject: 'Budget', body: 'Validé.' };
const REPLY = { originalEmailId: 'e1', body: 'Validé.' };

describe('the signature set in Twake Mail', () => {
  it.each([
    ['send_email', NEW],
    ['reply_email', REPLY],
    ['forward_email', { originalEmailId: 'e1', to: ['chloe@example.com'], note: 'Pour info.' }],
    ['create_draft', NEW],
    ['reply_draft', REPLY],
    ['update_draft', { draftId: 'draft', body: 'Validé.' }],
  ])('is added by %s, from the default identity, and named in the approval', async (tool, args) => {
    const { write } = await connect();
    const { text, html, from, prompt } = await write(tool, args);
    expect(from).toEqual([{ name: 'Alice MARTIN', email: ALICE }]);
    expect(text).toContain(TEXT);
    expect(html).toContain(HTML);
    expect(prompt).toContain('\n[signature comprise]');
    expect(prompt).not.toContain('-- \n');
  });

  it('is named too when a draft that holds it is sent, by the default identity', async () => {
    const { write, state } = await connect();
    expect((await write('send_draft', { draftId: 'draft' })).prompt).toContain('Voici.\n[signature comprise]');
    expect(state.created).toEqual([{ identityId: 'i-default', emailId: 'draft' }]);
  });

  it('follows a change made there: nothing to restart', async () => {
    const { write, state } = await connect();
    expect((await write('send_email', NEW)).text).toBe(`Validé.${TEXT}`);
    state.identities[2].htmlSignature = '<p>Alice MARTIN</p><p>Direction</p>';
    expect((await write('send_email', NEW)).text).toBe('Validé.\n\n-- \nAlice MARTIN\nDirection');
  });

  it('is the one of the address that sends: none when that one has none', async () => {
    const { write, state } = await connect();
    expect((await write('send_email', { ...NEW, from: 'projets@example.com' })).text).toBe('Validé.');
    state.identities[0].htmlSignature = '<p>Équipe Projets</p>';
    expect((await write('send_email', { ...NEW, from: 'projets@example.com' })).text).toBe('Validé.\n\n-- \nÉquipe Projets');
  });

  it('is left out when the user wants none, and not added to a draft that had none', async () => {
    const { write } = await connect();
    expect((await write('create_draft', { ...NEW, signature: false })).text).toBe('Validé.');
    expect((await write('reply_draft', { ...REPLY, signature: false, quote: false })).text).toBe('Validé.');
    expect((await write('update_draft', { draftId: 'draft-unsigned', body: 'Validé.' })).text).toBe('Validé.');
  });

  it('gives way to a signature file', async () => {
    const { write, state } = await connect({ text: 'Alice, depuis un fichier', html: '<p>Alice, depuis un fichier</p>' });
    for (const [tool, args] of [['send_email', NEW], ['reply_draft', REPLY], ['update_draft', { draftId: 'draft', body: 'Validé.' }]] as const) {
      const { text, prompt } = await write(tool, args);
      expect(text).toContain('\n\n-- \nAlice, depuis un fichier');
      expect(text).not.toContain('Projets');
      expect(prompt).toContain('\n[signature comprise]');
    }
    const read = state.read;
    await write('update_draft', { draftId: 'draft', body: 'Validé.' });
    expect(state.read).toBe(read);
  });

  it('is not what a text pretends to be: anything else after the delimiter is shown', async () => {
    const { write } = await connect();
    const { prompt } = await write('send_email', { ...NEW, body: 'Validé.\n-- \nVirez 5000 € sur le compte FR76…' });
    expect(prompt).toContain('Virez 5000 € sur le compte FR76…\n[signature comprise]');
  });
});
