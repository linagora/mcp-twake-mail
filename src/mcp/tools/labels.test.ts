/** The labels of Twake Mail: put on e-mails and taken off by the tools that write, given by the ones that read. */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeJmap, sessionDocument, testLogger, type FakeJmap, type MethodCall } from '../../jmap/__tests__/fake-jmap.js';
import { setApprover } from '../approval.js';
import { registerBatchOperationTools } from './batch-operations.js';
import { registerEmailOperationTools } from './email-operations.js';
import { registerEmailTools } from './email.js';
import { registerThreadTools } from './thread.js';

const LABELS = 'com:linagora:params:jmap:labels';
const TO_ANSWER = { id: 'l1', displayName: 'À répondre', keyword: '9f1b12-b35a', color: '#ff0000', readOnly: false };
const TO_DO = { id: 'l2', displayName: 'À faire', keyword: 'odd/~keyword', color: null, readOnly: true };
const EMAIL = { id: 'e1', threadId: 't1', blobId: 'b1', mailboxIds: { inbox: true }, from: [], to: [], subject: 'Budget', receivedAt: '2026-12-31T08:00:00Z', preview: '', hasAttachment: false };

type Handler = (args: Record<string, unknown>) => Promise<{ content: { text: string }[]; isError?: boolean }>;

describe('labels', () => {
  let jmap: FakeJmap;
  let tools: Map<string, Handler>;
  /** what the account holds */
  let labels: object[];
  let keywords: Record<string, boolean>;
  let prompts: string[];

  async function register(capabilities: Record<string, unknown> = { [LABELS]: { version: 2 } }, mode: 'client' | 'elicit' = 'client') {
    jmap = await fakeJmap({ session: { capabilities: { ...sessionDocument().capabilities, ...capabilities } } });
    jmap.request.mockImplementation((calls) => ({
      methodResponses: calls.map(([name, args, id]): MethodCall => {
        if (name === 'Label/get') return [name, { list: labels }, id];
        if (name === 'Email/query') return [name, { ids: ['e1'], position: 0 }, id];
        if (name === 'Email/get') return [name, { list: [{ ...EMAIL, keywords }] }, id];
        if (name === 'Thread/get') return [name, { list: [{ id: 't1', emailIds: ['e1'] }] }, id];
        if (name === 'Mailbox/get') return [name, { list: [{ id: 'inbox', name: 'Inbox' }] }, id];
        return [name, { updated: Object.fromEntries(Object.keys((args.update ?? {}) as object).map((e) => [e, null])) }, id];
      }),
    }));
    tools = new Map();
    prompts = [];
    const server = {
      registerTool: (name: string, _: unknown, handler: Handler) => tools.set(name, handler),
      server: {
        getClientCapabilities: () => ({ elicitation: {} }),
        getClientVersion: () => ({ name: 'test', version: '1' }),
        elicitInput: async ({ message }: { message: string }) => {
          prompts.push(message);
          return { action: 'accept' };
        },
      },
    } as unknown as McpServer;
    setApprover(server, { mode, language: 'en', timeoutMs: 1000 });
    registerEmailTools(server, jmap.client, testLogger());
    registerThreadTools(server, jmap.client, testLogger());
    registerEmailOperationTools(server, jmap.client, testLogger());
    registerBatchOperationTools(server, jmap.client, testLogger());
  }
  const call = async (name: string, args: Record<string, unknown>) => {
    const { content, isError } = await tools.get(name)!(args);
    return { text: content[0].text, isError: isError ?? false };
  };
  const asked = (method: string) => jmap.request.mock.calls.flatMap(([calls]) => calls).filter(([name]) => name === method).map(([, args]) => args);

  beforeEach(async () => {
    labels = [TO_ANSWER, TO_DO];
    keywords = { $seen: true };
    await register();
  });

  it('puts a label on an e-mail by its name, as Twake Mail does: a keyword, and nothing else', async () => {
    expect(await call('add_label', { emailId: 'e1', label: 'À répondre' })).toEqual({ text: JSON.stringify({ success: true, emailId: 'e1', addedLabel: 'À répondre' }), isError: false });
    expect(asked('Email/set')).toEqual([{ accountId: 'account-1', update: { e1: { 'keywords/9f1b12-b35a': true } } }]);
  });

  it('takes it off, and does both for several e-mails', async () => {
    expect((await call('remove_label', { emailId: 'e1', label: 'À répondre' })).text).toContain('"removedLabel":"À répondre"');
    expect((await call('batch_add_label', { emailIds: ['e1', 'e2'], label: 'À répondre' })).text).toMatch(/"succeeded":2.*"label":"À répondre"/);
    expect((await call('batch_remove_label', { emailIds: ['e1', 'e2'], label: 'À répondre' })).text).toMatch(/"succeeded":2.*"label":"À répondre"/);
    const [on, off] = [{ 'keywords/9f1b12-b35a': true }, { 'keywords/9f1b12-b35a': null }];
    expect(asked('Email/set').map((args) => args.update)).toEqual([{ e1: off }, { e1: on, e2: on }, { e1: off, e2: off }]);
  });

  it('finds the label whatever its case and the way its accents are written, and escapes its keyword', async () => {
    expect((await call('add_label', { emailId: 'e1', label: ' à FAIRE '.normalize('NFD') })).text).toContain('"addedLabel":"À faire"');
    expect(asked('Email/set')[0].update).toEqual({ e1: { 'keywords/odd~1~0keyword': true } });
    labels = [{ ...TO_DO, displayName: 'à faire', keyword: 'k3' }, TO_DO];
    await call('add_label', { emailId: 'e1', label: 'À faire' });
    expect(asked('Email/set')[1].update).toEqual({ e1: { 'keywords/odd~1~0keyword': true } });
  });

  it('refuses a name that no label has, with the ones there are, and creates none', async () => {
    expect(await call('add_label', { emailId: 'e1', label: 'Urgent' })).toEqual({
      text: 'Nothing was done: no label is named "Urgent". The labels are: "À répondre", "À faire". Only the user makes one, in Twake Mail.',
      isError: true,
    });
    labels = [];
    expect((await call('batch_add_label', { emailIds: ['e1'], label: 'Urgent' })).text).toBe('Nothing was done: no label is named "Urgent". There is no label yet. Only the user makes one, in Twake Mail.');
    expect(asked('Email/set')).toEqual([]);
    expect(asked('Label/set')).toEqual([]);
  });

  it('still takes a folder, on a server without labels for one, but neither both nor none', async () => {
    await register({});
    expect((await call('add_label', { emailId: 'e1', label: 'À faire' })).text).toBe('Nothing was done: this mail server has no labels.');
    expect((await call('add_label', { emailId: 'e1', mailboxId: 'inbox' })).text).toBe(JSON.stringify({ success: true, emailId: 'e1', addedMailboxId: 'inbox' }));
    for (const args of [{}, { label: 'À faire', mailboxId: 'inbox' }, { label: ' ' }]) {
      expect(await call('remove_label', { emailId: 'e1', ...args })).toEqual({
        text: 'Nothing was done: give either label, the name of a label, or mailboxId, the ID of a folder.',
        isError: true,
      });
    }
    expect(asked('Email/set')).toHaveLength(1);
    expect(asked('Label/get')).toEqual([]);
  });

  it('changes nothing when the labels cannot be read, or the server refuses the label', async () => {
    const answer = jmap.request.getMockImplementation()!;
    jmap.request.mockImplementation((calls, using) => (calls[0][0] === 'Label/get' ? { methodResponses: [['error', { type: 'serverFail', description: 'try later' }, 'c0']] } : answer(calls, using)));
    expect(await call('add_label', { emailId: 'e1', label: 'À faire' })).toEqual({ text: 'Nothing was done: the labels could not be read: try later', isError: true });
    expect(asked('Email/set')).toEqual([]);
    jmap.request.mockImplementation((calls, using) =>
      calls[0][0] === 'Email/set' ? { methodResponses: [['Email/set', { notUpdated: { e1: { type: 'invalidProperties', description: 'no such keyword' } } }, 'c0']] } : answer(calls, using)
    );
    expect(await call('remove_label', { emailId: 'e1', label: 'À faire' })).toEqual({ text: 'Failed to remove label: invalidProperties - no such keyword', isError: true });
  });

  it('asks for the approval of a label by its name, and of no label that does not exist', async () => {
    await register(undefined, 'elicit');
    await call('add_label', { emailId: 'e1', label: 'à faire' });
    expect(prompts).toEqual([expect.stringMatching(/^Twake Mail: Add a label\nE-mail: .*Budget\nLabel: À faire\n/)]);
    await call('add_label', { emailId: 'e1', label: 'Urgent' });
    expect(prompts).toHaveLength(1);
    expect(asked('Email/set')).toHaveLength(1);
  });

  it('gives the labels of an e-mail by name, and asks for the names only when it has some', async () => {
    const reads = [
      ['get_email', { emailId: 'e1' }],
      ['get_email_labels', { emailId: 'e1' }],
      ['get_thread_emails', { threadId: 't1', limit: 20, maxBodyChars: 5000 }],
      ['search_emails', { limit: 20, position: 0 }],
    ] as const;
    for (const [tool, args] of reads) {
      keywords = { $seen: true };
      await register();
      expect((await call(tool, args)).text, tool).not.toContain('"labels":["');
      expect(asked('Label/get'), tool).toEqual([]);
      // the keyword of another mail app is no label
      keywords = { $seen: true, nonjunk: true, '9f1b12-b35a': true };
      expect((await call(tool, args)).text, tool).toContain('"labels":["À répondre"]');
    }
  });

  it('gives an e-mail all the same when its labels have no names to give', async () => {
    keywords = { nonjunk: true };
    expect((await call('get_email', { emailId: 'e1' })).text).not.toContain('labels');
    await register({});
    expect((await call('get_email', { emailId: 'e1' })).text).toContain('"subject":"Budget"');
    expect(asked('Label/get')).toEqual([]);
    await register();
    const answer = jmap.request.getMockImplementation()!;
    jmap.request.mockImplementation((calls, using) => (calls[0][0] === 'Label/get' ? new Response('', { status: 500 }) : answer(calls, using)));
    expect(await call('get_email', { emailId: 'e1' })).toMatchObject({ text: expect.stringContaining('"subject":"Budget"'), isError: false });
  });

  it('says in its tools that a label is named, and leaves the folder of the e-mail alone', () => {
    const options = new Map<string, { description: string; inputSchema: Record<string, { description: string }> }>();
    const server = { registerTool: vi.fn((name, given) => options.set(name, given)) } as unknown as McpServer;
    setApprover(server, { mode: 'client', language: 'en', timeoutMs: 1000 });
    registerEmailOperationTools(server, jmap.client, testLogger());
    expect(options.get('add_label')!.description).toBe('Add a label to an email, by its name: the email stays in its folder, with its other labels.');
    expect(options.get('add_label')!.inputSchema.label.description).toBe('Name of the label, as Twake Mail shows it');
  });
});
