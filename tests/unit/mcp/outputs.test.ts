/**
 * What the tools send the model, as an MCP client receives it from a JMAP server: the text of a
 * mail (its HTML on request), a light list of mailboxes, light search results and whether more
 * remain, and compact JSON.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { registerAllTools } from '../../../src/mcp/tools/index.js';
import { setApprover } from '../../../src/mcp/approval.js';
import { fakeJmap, testLogger } from '../../../src/jmap/__tests__/fake-jmap.js';

const TEXT = 'Peux-tu valider le budget ?';
const HTML = '<p>Peux-tu valider le <b>budget</b> ?</p>';
/** 122 characters: "définitifs" holds the 99th and the 100th, so the cut goes back to the word before */
const LONG_PREVIEW = 'Bonjour Alice, voici le compte rendu de la réunion budgétaire de jeudi dernier, avec les chiffres définitifs du trimestre.';

/** A mail with a text part and an HTML part, as a mail client writes it */
const MAIL = {
  id: 'e1',
  blobId: 'b1',
  threadId: 't1',
  mailboxIds: { 'mb-inbox': true },
  keywords: { $seen: true },
  from: [{ name: 'Bob DURAND', email: 'bob.durand@example.com' }],
  to: [{ name: 'Alice MARTIN', email: 'alice.martin@example.com' }],
  cc: [{ name: 'Carole PETIT', email: 'carole.petit@example.com' }],
  subject: 'Budget 2027',
  receivedAt: '2026-10-30T13:02:00Z',
  preview: TEXT,
  hasAttachment: true,
  size: 2048,
  textBody: [{ partId: '1', type: 'text/plain' }],
  htmlBody: [{ partId: '2', type: 'text/html' }],
  attachments: [{ partId: '3', blobId: 'att1', type: 'application/pdf', name: 'budget.pdf', size: 1024 }],
};

/** A mail with an HTML part only, as many newsletters: RFC 8621 lists that part in textBody too; its preview is a long one */
const HTML_ONLY = { ...MAIL, id: 'e2', preview: LONG_PREVIEW, textBody: [{ partId: '1', type: 'text/html' }], htmlBody: [{ partId: '1', type: 'text/html' }] };

const MAILS: Record<string, typeof MAIL> = { e1: MAIL, e2: HTML_ONLY };
const CONTENT: Record<string, string> = { 'text/plain': TEXT, 'text/html': HTML };

/** The mails of each thread, oldest first: the budget mail, then an answer in HTML only; and a thread the server gives without mails */
const THREADS: Record<string, string[]> = { t1: ['e1', 'e2'], 't-empty': [] };

/** What every search finds, newest first */
const FOUND = ['e1', 'e2'];

/** The properties of a JMAP object that a request asks for (all of them without a list), its id always */
function pick(object: object, properties: unknown): Record<string, unknown> {
  const wanted = properties as string[] | undefined;
  return Object.fromEntries(Object.entries(object).filter(([key]) => key === 'id' || !wanted || wanted.includes(key)));
}

/**
 * An Email/get answer as a JMAP server gives it (RFC 8621): the properties asked for, and the
 * values of the parts listed in textBody, or in htmlBody, only when asked.
 */
function emailGet(args: Record<string, unknown>) {
  const ids = args.ids as string[];
  return {
    list: ids.map((id) => {
      const mail = MAILS[id];
      const parts = [
        ...(args.fetchTextBodyValues || args.fetchAllBodyValues ? mail.textBody : []),
        ...(args.fetchHTMLBodyValues || args.fetchAllBodyValues ? mail.htmlBody : []),
      ];
      const bodyValues = Object.fromEntries(parts.map((part) => [part.partId, { value: CONTENT[part.type] }]));
      return pick({ ...mail, bodyValues }, args.properties);
    }),
  };
}

const RIGHTS = { mayReadItems: true, mayAddItems: true, mayRemoveItems: true, maySetSeen: true, maySetKeywords: true, mayCreateChild: true, mayRename: false, mayDelete: false, maySubmit: true };

/** The inbox, and a folder of the user's under it that IMAP clients hide (unsubscribed) */
const MAILBOXES = [
  { id: 'mb-inbox', name: 'Inbox', role: 'inbox', parentId: null, sortOrder: 10, totalEmails: 12, unreadEmails: 3, totalThreads: 10, unreadThreads: 2, myRights: RIGHTS, isSubscribed: true },
  { id: 'mb-proj', name: 'Projets', role: null, parentId: 'mb-inbox', sortOrder: 0, totalEmails: 4, unreadEmails: 0, totalThreads: 4, unreadThreads: 0, myRights: { ...RIGHTS, mayRename: true, mayDelete: true }, isSubscribed: false },
];

/** A Mailbox/get answer: the mailboxes asked for, or all of them, with the properties asked for */
function mailboxGet(args: Record<string, unknown>) {
  const ids = args.ids as string[] | undefined;
  return {
    list: MAILBOXES.filter((mailbox) => !ids || ids.includes(mailbox.id)).map((mailbox) => pick(mailbox, args.properties)),
    notFound: [],
  };
}

/** What the fake JMAP server answers to each method */
function answer(method: string, args: Record<string, unknown>): Record<string, unknown> {
  switch (method) {
    case 'Email/get':
      return emailGet(args);
    case 'Mailbox/get':
      return mailboxGet(args);
    case 'Email/query': {
      // as the JMAP server of Twake: the page asked for, and no total even when asked for one
      const position = (args.position as number | undefined) ?? 0;
      return { ids: FOUND.slice(position, position + ((args.limit as number | undefined) ?? FOUND.length)), position };
    }
    case 'Thread/get':
      return { list: (args.ids as string[]).map((id) => ({ id, emailIds: THREADS[id] })), notFound: [] };
    case 'Mailbox/set':
      return {
        created: Object.fromEntries(Object.keys((args.create as object) ?? {}).map((key) => [key, { id: 'mb-new' }])),
        updated: Object.fromEntries(Object.keys((args.update as object) ?? {}).map((id) => [id, null])),
        destroyed: (args.destroy as string[]) ?? [],
      };
    default:
      return {};
  }
}

/** Where download_attachment saves files in these tests */
const downloadDir = mkdtempSync(join(tmpdir(), 'mail-outputs-'));
afterAll(() => rmSync(downloadDir, { recursive: true, force: true }));

/** The MCP server with every tool, over a fake JMAP server, and a client that accepts every write */
async function connect() {
  const jmap = await fakeJmap({ accountId: 'acc', session: { username: 'alice.martin@example.com' } });
  jmap.request.mockImplementation(async (calls) => {
    // a back-reference (#ids) reads the ids that an earlier call of the same request answered
    const answered: Record<string, Record<string, unknown>> = {};
    return {
      methodResponses: calls.map(([method, args, id]) => {
        const reference = args['#ids'] as { resultOf: string; path: string } | undefined;
        answered[id] = answer(method, reference ? { ...args, ids: answered[reference.resultOf][reference.path.slice(1)] } : args);
        return [method, answered[id], id];
      }),
    };
  });
  jmap.download.mockImplementation(() => new Uint8Array(10));
  const server = new McpServer({ name: 't', version: '0' });
  setApprover(server, { mode: 'elicit', language: 'en', timeoutMs: 2000, as: 'alice.martin@example.com', timeZone: 'Europe/Paris' });
  registerAllTools(server, jmap.client, testLogger(), undefined, { downloadDir });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'c', version: '0' }, { capabilities: { elicitation: { form: {} } } });
  client.setRequestHandler(ElicitRequestSchema, async () => ({ action: 'accept', content: {} }));
  await Promise.all([server.connect(a), client.connect(b)]);
  /** All that the client receives, checked against the schema of MCP */
  const receive = async (name: string, args: Record<string, unknown> = {}) => {
    const result = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: Array<{ type: string; text: string }> };
    if (result.isError) throw new Error(`${name}: ${result.content[0].text}`);
    return result;
  };
  return {
    receive,
    /** The text the model receives */
    call: async (name: string, args?: Record<string, unknown>): Promise<string> => (await receive(name, args)).content[0].text,
    /** The arguments of each call of a JMAP method the server received */
    asked: (method: string) => jmap.request.mock.calls.flatMap(([calls]) => calls).filter(([name]) => name === method).map(([, args]) => args),
  };
}

describe('get_email', () => {
  it('sends the text of a mail, and does not ask the server for its HTML', async () => {
    const { call, asked } = await connect();
    const mail = JSON.parse(await call('get_email', { emailId: 'e1' }));
    expect(mail.textBody).toBe(TEXT);
    expect(mail).not.toHaveProperty('htmlBody');
    expect(asked('Email/get')).toEqual([expect.objectContaining({ fetchTextBodyValues: true })]);
    expect(asked('Email/get')[0].fetchHTMLBodyValues).toBeFalsy();
  });

  it('sends an HTML-only mail once, in textBody, where the server puts it', async () => {
    const { call } = await connect();
    const mail = JSON.parse(await call('get_email', { emailId: 'e2' }));
    expect(mail.textBody).toBe(HTML);
    expect(mail).not.toHaveProperty('htmlBody');
  });

  it('sends its HTML too when asked', async () => {
    const { call, asked } = await connect();
    const mail = JSON.parse(await call('get_email', { emailId: 'e1', includeHtml: true }));
    expect(mail).toMatchObject({ textBody: TEXT, htmlBody: HTML });
    expect(asked('Email/get')).toEqual([expect.objectContaining({ fetchTextBodyValues: true, fetchHTMLBodyValues: true })]);
  });
});

describe('get_thread_emails', () => {
  it('sends the text of each mail of a thread, an HTML-only one once, and does not ask the server for HTML', async () => {
    const { call, asked } = await connect();
    const { emails } = JSON.parse(await call('get_thread_emails', { threadId: 't1' }));
    expect(emails.map((mail: { textBody: string }) => mail.textBody)).toEqual([TEXT, HTML]);
    for (const mail of emails) expect(mail).not.toHaveProperty('htmlBody');
    expect(asked('Email/get')[0].fetchHTMLBodyValues).toBeFalsy();
  });

  it('sends their HTML too when asked', async () => {
    const { call, asked } = await connect();
    const { emails } = JSON.parse(await call('get_thread_emails', { threadId: 't1', includeHtml: true }));
    expect(emails[0]).toMatchObject({ textBody: TEXT, htmlBody: HTML });
    expect(asked('Email/get')).toEqual([expect.objectContaining({ fetchHTMLBodyValues: true })]);
  });
});

describe('list_mailboxes', () => {
  it('lists the mailboxes without their rights, order or thread counts, which get_mailbox gives', async () => {
    const { call, asked } = await connect();
    expect(JSON.parse(await call('list_mailboxes'))).toEqual([
      { id: 'mb-inbox', name: 'Inbox', role: 'inbox', parentId: null, totalEmails: 12, unreadEmails: 3, isSubscribed: true },
      { id: 'mb-proj', name: 'Projets', role: null, parentId: 'mb-inbox', totalEmails: 4, unreadEmails: 0, isSubscribed: false },
    ]);
    expect(asked('Mailbox/get')[0].properties).not.toContain('myRights');
    expect(JSON.parse(await call('get_mailbox', { mailboxId: 'mb-inbox' }))).toMatchObject({ sortOrder: 10, totalThreads: 10, unreadThreads: 2, myRights: RIGHTS });
  });
});

describe('search_emails', () => {
  it('sends for each mail only what a list of results needs, and leaves the rest to get_email', async () => {
    const { call } = await connect();
    const page = JSON.parse(await call('search_emails', { limit: 1 }));
    expect(page.emails).toEqual([
      {
        id: 'e1',
        threadId: 't1',
        from: [{ name: 'Bob DURAND', email: 'bob.durand@example.com' }],
        subject: 'Budget 2027',
        receivedAt: '2026-10-30T13:02:00Z',
        preview: TEXT,
        isRead: true,
        isFlagged: false,
        hasAttachment: true,
        mailboxNames: ['Inbox'],
      },
    ]);
  });

  it('does not ask the server for the recipients or the blob of the mails it lists', async () => {
    const { call, asked } = await connect();
    await call('search_emails', {});
    const { properties } = asked('Email/get')[0];
    for (const property of ['to', 'cc', 'blobId']) expect(properties).not.toContain(property);
  });

  it('cuts a long preview at the end of a word within 100 characters, and keeps a short one whole', async () => {
    const { call } = await connect();
    const page = JSON.parse(await call('search_emails', {}));
    expect(page.emails.map((mail: { preview: string }) => mail.preview)).toEqual([
      TEXT,
      'Bonjour Alice, voici le compte rendu de la réunion budgétaire de jeudi dernier, avec les chiffres…',
    ]);
  });

  it('says that more results remain, without a total the server does not give', async () => {
    const { call } = await connect();
    const page = JSON.parse(await call('search_emails', { limit: 1 }));
    expect(page).toMatchObject({ position: 0, returned: 1, hasMore: true });
    expect(page).not.toHaveProperty('total');
    expect(page.emails.map((mail: { id: string }) => mail.id)).toEqual(['e1']);
  });

  it('says when no result remains after the page', async () => {
    const { call } = await connect();
    const page = JSON.parse(await call('search_emails', { limit: 1, position: 1 }));
    expect(page).toMatchObject({ position: 1, returned: 1, hasMore: false });
    expect(page.emails.map((mail: { id: string }) => mail.id)).toEqual(['e2']);
  });
});

describe('get_attachment_files', () => {
  it('sends a file as an embedded resource, next to the list the model reads', async () => {
    const { receive } = await connect();
    expect(await receive('get_attachment_files', { emailId: 'e1' })).toEqual({
      content: [
        {
          type: 'text',
          text: '{"emailId":"e1","files":[{"blobId":"att1","name":"budget.pdf","type":"application/pdf","size":10}],"leftOut":[]}',
        },
        { type: 'resource', resource: { uri: 'twake-mail://attachments/att1/budget.pdf', mimeType: 'application/pdf', blob: 'AAAAAAAAAAAAAA==' } },
      ],
    });
  });
});

describe('JSON', () => {
  // every tool that used to indent it: two spaces a level, a line a value
  it.each([
    ['get_email', { emailId: 'e1' }],
    ['search_emails', {}],
    ['get_email_labels', { emailId: 'e1' }],
    ['list_mailboxes', {}],
    ['get_mailbox', { mailboxId: 'mb-inbox' }],
    ['get_thread', { threadId: 't1' }],
    ['get_thread_emails', { threadId: 't1' }],
    ['get_thread_emails', { threadId: 't-empty' }],
    ['get_attachments', { emailId: 'e1' }],
    ['download_attachment', { blobId: 'att1', name: 'budget.pdf', type: 'application/pdf' }],
    ['download_attachment', { blobId: 'att1', name: 'budget.pdf', type: 'application/pdf', save: true }],
    ['create_mailbox', { name: 'Factures' }],
    ['rename_mailbox', { mailboxId: 'mb-proj', newName: 'Projets 2027' }],
    ['delete_mailbox', { mailboxId: 'mb-proj' }],
  ] as Array<[string, Record<string, unknown>]>)('is compact in what %s sends for %j', async (tool, args) => {
    const { call } = await connect();
    const text = await call(tool, args);
    expect(text).toBe(JSON.stringify(JSON.parse(text)));
  });
});
