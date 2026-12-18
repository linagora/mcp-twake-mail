/**
 * Tests for thread MCP tools - get_thread, get_thread_emails.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { registerThreadTools } from './thread.js';
import { fakeJmap, testLogger, type FakeJmap } from '../../jmap/__tests__/fake-jmap.js';
import type { Logger } from '../../config/logger.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

// Mock types
type ToolHandler = (args: Record<string, unknown>) => Promise<{
  content: Array<{ type: string; text: string }>;
  isError?: boolean;
}>;

describe('registerThreadTools', () => {
  let mockServer: McpServer;
  let jmap: FakeJmap;
  let mockLogger: Logger;
  let registeredTools: Map<string, ToolHandler>;

  beforeEach(async () => {
    registeredTools = new Map();

    // Mock MCP server
    mockServer = {
      registerTool: vi.fn((name: string, _options: unknown, handler: ToolHandler) => {
        registeredTools.set(name, handler);
      }),
    } as unknown as McpServer;

    // Fake JMAP server
    jmap = await fakeJmap();

    // Mock logger (silent)
    mockLogger = {
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    } as unknown as Logger;

    // Register all tools
    registerThreadTools(mockServer, jmap.client, mockLogger);
  });

  describe('get_thread', () => {
    it('returns thread with emailIds array on success', async () => {
      jmap.request.mockResolvedValue({
        methodResponses: [
          [
            'Thread/get',
            {
              accountId: 'account-1',
              list: [{ id: 'thread-1', emailIds: ['email-1', 'email-2', 'email-3'] }],
              notFound: [],
            },
            'getThread',
          ],
        ],
      });

      const handler = registeredTools.get('get_thread')!;
      const result = await handler({ threadId: 'thread-1' });

      expect(result.isError).toBeUndefined();
      const parsed = JSON.parse(result.content[0].text);
      expect(parsed).toEqual({
        id: 'thread-1',
        emailIds: ['email-1', 'email-2', 'email-3'],
      });
    });

    it('returns error when thread not found (notFound array)', async () => {
      jmap.request.mockResolvedValue({
        methodResponses: [
          [
            'Thread/get',
            { accountId: 'account-1', list: [], notFound: ['thread-nonexistent'] },
            'getThread',
          ],
        ],
      });

      const handler = registeredTools.get('get_thread')!;
      const result = await handler({ threadId: 'thread-nonexistent' });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Thread not found');
    });

    it('returns error when thread not found (empty list)', async () => {
      jmap.request.mockResolvedValue({
        methodResponses: [
          ['Thread/get', { accountId: 'account-1', list: [], notFound: [] }, 'getThread'],
        ],
      });

      const handler = registeredTools.get('get_thread')!;
      const result = await handler({ threadId: 'thread-missing' });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Thread not found');
    });

    it('returns error on JMAP error', async () => {
      jmap.request.mockResolvedValue({
        methodResponses: [
          ['error', { type: 'serverError', description: 'Internal server error' }, 'getThread'],
        ],
      });

      const handler = registeredTools.get('get_thread')!;
      const result = await handler({ threadId: 'thread-1' });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Failed to retrieve thread');
      expect(result.content[0].text).toContain('Internal server error');
    });

    it('handles exception gracefully', async () => {
      jmap.request.mockRejectedValue(new Error('Network error'));

      const handler = registeredTools.get('get_thread')!;
      const result = await handler({ threadId: 'thread-1' });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Error retrieving thread');
      expect(result.content[0].text).toContain('Network error');
    });
  });

  describe('get_thread_emails', () => {
    it('returns array of transformed emails on success', async () => {
      const mockEmails = [
        {
          id: 'email-1',
          blobId: 'blob-1',
          threadId: 'thread-1',
          mailboxIds: { inbox: true },
          keywords: { $seen: true },
          receivedAt: '2024-01-01T10:00:00Z',
          subject: 'First email',
          from: [{ name: 'Alice', email: 'alice@example.com' }],
          to: [{ name: 'Bob', email: 'bob@example.com' }],
          preview: 'First email content',
        },
        {
          id: 'email-2',
          blobId: 'blob-2',
          threadId: 'thread-1',
          mailboxIds: { inbox: true },
          keywords: {},
          receivedAt: '2024-01-01T11:00:00Z',
          subject: 'Re: First email',
          from: [{ name: 'Bob', email: 'bob@example.com' }],
          to: [{ name: 'Alice', email: 'alice@example.com' }],
          preview: 'Reply content',
        },
      ];

      // First call: Thread/get
      // Second call: Email/get
      jmap.request
        .mockResolvedValueOnce({
          methodResponses: [
            [
              'Thread/get',
              {
                accountId: 'account-1',
                list: [{ id: 'thread-1', emailIds: ['email-1', 'email-2'] }],
                notFound: [],
              },
              'getThread',
            ],
          ],
        })
        .mockResolvedValueOnce({
          methodResponses: [
            ['Email/get', { accountId: 'account-1', list: mockEmails }, 'getEmails'],
          ],
        });

      const handler = registeredTools.get('get_thread_emails')!;
      const result = await handler({ threadId: 'thread-1' });

      expect(result.isError).toBeUndefined();
      const parsed = JSON.parse(result.content[0].text);
      expect(parsed.threadId).toBe('thread-1');
      expect(parsed.emails).toHaveLength(2);
      expect(parsed.emails[0].id).toBe('email-1');
      expect(parsed.emails[1].id).toBe('email-2');
      // Check transformation worked (keywords -> boolean flags)
      expect(parsed.emails[0].isRead).toBe(true);
      expect(parsed.emails[1].isRead).toBe(false);
    });

    it('returns error when thread not found', async () => {
      jmap.request.mockResolvedValue({
        methodResponses: [
          [
            'Thread/get',
            { accountId: 'account-1', list: [], notFound: ['thread-nonexistent'] },
            'getThread',
          ],
        ],
      });

      const handler = registeredTools.get('get_thread_emails')!;
      const result = await handler({ threadId: 'thread-nonexistent' });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Thread not found');
    });

    it('returns empty array for empty thread (no emails)', async () => {
      jmap.request.mockResolvedValue({
        methodResponses: [
          [
            'Thread/get',
            {
              accountId: 'account-1',
              list: [{ id: 'thread-empty', emailIds: [] }],
              notFound: [],
            },
            'getThread',
          ],
        ],
      });

      const handler = registeredTools.get('get_thread_emails')!;
      const result = await handler({ threadId: 'thread-empty' });

      expect(result.isError).toBeUndefined();
      const parsed = JSON.parse(result.content[0].text);
      expect(parsed.threadId).toBe('thread-empty');
      expect(parsed.emails).toEqual([]);
    });

    it('preserves emailIds order (oldest-first)', async () => {
      // Note: emails returned from Email/get may be in different order than requested
      // The tool should reorder them to match the original emailIds order
      const mockEmails = [
        {
          id: 'email-3',
          blobId: 'blob-3',
          threadId: 'thread-1',
          mailboxIds: { inbox: true },
          keywords: {},
          receivedAt: '2024-01-03T10:00:00Z',
          subject: 'Third',
          from: [],
          to: [],
        },
        {
          id: 'email-1',
          blobId: 'blob-1',
          threadId: 'thread-1',
          mailboxIds: { inbox: true },
          keywords: {},
          receivedAt: '2024-01-01T10:00:00Z',
          subject: 'First',
          from: [],
          to: [],
        },
        {
          id: 'email-2',
          blobId: 'blob-2',
          threadId: 'thread-1',
          mailboxIds: { inbox: true },
          keywords: {},
          receivedAt: '2024-01-02T10:00:00Z',
          subject: 'Second',
          from: [],
          to: [],
        },
      ];

      jmap.request
        .mockResolvedValueOnce({
          methodResponses: [
            [
              'Thread/get',
              {
                accountId: 'account-1',
                list: [{ id: 'thread-1', emailIds: ['email-1', 'email-2', 'email-3'] }],
                notFound: [],
              },
              'getThread',
            ],
          ],
        })
        .mockResolvedValueOnce({
          methodResponses: [
            // Emails returned in different order
            ['Email/get', { accountId: 'account-1', list: mockEmails }, 'getEmails'],
          ],
        });

      const handler = registeredTools.get('get_thread_emails')!;
      const result = await handler({ threadId: 'thread-1' });

      expect(result.isError).toBeUndefined();
      const parsed = JSON.parse(result.content[0].text);
      // Should be in order: email-1, email-2, email-3 (oldest-first per RFC 8621)
      expect(parsed.emails[0].id).toBe('email-1');
      expect(parsed.emails[1].id).toBe('email-2');
      expect(parsed.emails[2].id).toBe('email-3');
    });

    it('returns error on Email/get failure after successful Thread/get', async () => {
      jmap.request
        .mockResolvedValueOnce({
          methodResponses: [
            [
              'Thread/get',
              {
                accountId: 'account-1',
                list: [{ id: 'thread-1', emailIds: ['email-1'] }],
                notFound: [],
              },
              'getThread',
            ],
          ],
        })
        .mockResolvedValueOnce({
          methodResponses: [
            ['error', { type: 'serverError', description: 'Email fetch failed' }, 'getEmails'],
          ],
        });

      const handler = registeredTools.get('get_thread_emails')!;
      const result = await handler({ threadId: 'thread-1' });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Failed to retrieve thread emails');
      expect(result.content[0].text).toContain('Email fetch failed');
    });

    it('handles exception gracefully', async () => {
      jmap.request.mockRejectedValue(new Error('Connection timeout'));

      const handler = registeredTools.get('get_thread_emails')!;
      const result = await handler({ threadId: 'thread-1' });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Error retrieving thread emails');
      expect(result.content[0].text).toContain('Connection timeout');
    });
  });

  describe('get_thread_emails, as an MCP client calls it', () => {
    interface Body {
      text: string;
      /** an HTML part only, which RFC 8621 lists in textBody too */
      htmlOnly?: boolean;
    }
    /** A thread of mails with these bodies, oldest first, on a JMAP server that sends the mails asked for */
    async function threadOf(bodies: Array<string | Body>) {
      const ids = bodies.map((_, i) => `m${i}`);
      const mail = (id: string) => {
        const body = bodies[ids.indexOf(id)];
        const { text, htmlOnly } = typeof body === 'string' ? { text: body, htmlOnly: false } : body;
        // a single part: RFC 8621 lists it in textBody and in htmlBody
        const part = { partId: '1', type: htmlOnly ? 'text/html' : 'text/plain' };
        return {
          id,
          blobId: `b-${id}`,
          threadId: 't1',
          mailboxIds: { inbox: true },
          keywords: {},
          receivedAt: '2026-11-09T10:00:00Z',
          subject: 'Thursday',
          from: [],
          to: [],
          // a plain text fragment of the body, which the server writes (RFC 8621 §4.1.4)
          preview: text.slice(0, 256),
          textBody: [part],
          htmlBody: [part],
          bodyValues: { '1': { value: text } },
        };
      };
      /** What the server sends of a mail: the properties asked for, and its id (RFC 8620 §5.1) */
      const onlyAsked = (email: object, properties: string[] | undefined) =>
        properties ? Object.fromEntries(Object.entries(email).filter(([name]) => name === 'id' || properties.includes(name))) : email;
      jmap.request.mockImplementation(async (calls) => ({
        methodResponses: calls.map(([method, args, id]) =>
          method === 'Thread/get'
            ? [method, { list: [{ id: 't1', emailIds: ids }], notFound: [] }, id]
            : [method, { list: (args.ids as string[]).map((emailId) => onlyAsked(mail(emailId), args.properties as string[] | undefined)), notFound: [] }, id]
        ),
      }));
      const server = new McpServer({ name: 't', version: '0' });
      registerThreadTools(server, jmap.client, testLogger());
      const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: 'c', version: '0' });
      await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
      return async (args: Record<string, unknown> = {}) => {
        const result = (await client.callTool({ name: 'get_thread_emails', arguments: { threadId: 't1', ...args } })) as {
          isError?: boolean;
          content: Array<{ text: string }>;
        };
        expect(result.isError, result.content[0].text).toBeFalsy();
        return JSON.parse(result.content[0].text);
      };
    }
    const asked = () => jmap.request.mock.calls.flatMap(([calls]) => calls).filter(([method]) => method === 'Email/get');

    it('sends the last 20 mails by default, oldest first, and says how many older ones it leaves out', async () => {
      const call = await threadOf(Array.from({ length: 25 }, (_, i) => `Mail ${i}`));

      const out = await call();

      expect(out).toMatchObject({ threadId: 't1', total: 25, returned: 20, omitted: 5 });
      expect(out.emails.map((email: { id: string }) => email.id)).toEqual(Array.from({ length: 20 }, (_, i) => `m${i + 5}`));
      // the older mails are not read
      expect(asked()[0][1].ids).toHaveLength(20);
    });

    it('sends every mail of a thread no longer than limit, without omitted', async () => {
      const call = await threadOf(['First', 'Second', 'Third']);

      const out = await call({ limit: 3 });

      expect(out).toMatchObject({ total: 3, returned: 3 });
      expect(out).not.toHaveProperty('omitted');
    });

    const REPLY = 'Yes, Thursday works.\n\nOn Mon, Nov 9, 2026 at 10:00 AM Alice <alice@example.com> wrote:\n> Can we meet on Thursday?';
    const HTML_REPLY = '<p>Yes.</p><blockquote type="cite"><p>Can we meet on Thursday?</p></blockquote>';

    it('sends each mail without the text it quotes, a text part or an HTML one', async () => {
      const call = await threadOf(['Can we meet on Thursday?', REPLY, { text: HTML_REPLY, htmlOnly: true }]);

      const { emails } = await call();

      expect(emails.map((email: { textBody: string }) => email.textBody)).toEqual([
        'Can we meet on Thursday?',
        'Yes, Thursday works.\n\n[quoted text removed: includeQuotes: true or get_email gives it]',
        '<p>Yes.</p>[quoted text removed: includeQuotes: true or get_email gives it]',
      ]);
    });

    it('sends the text it quotes with includeQuotes', async () => {
      const call = await threadOf([REPLY, { text: HTML_REPLY, htmlOnly: true }]);

      const { emails } = await call({ includeQuotes: true });

      expect(emails.map((email: { textBody: string }) => email.textBody)).toEqual([REPLY, HTML_REPLY]);
    });

    it('cuts each body after maxBodyChars characters, 5000 by default, an emoji counting as one', async () => {
      const family = '👩‍👩‍👧';
      const call = await threadOf(['a'.repeat(5003), family.repeat(250)]);

      const byDefault = await call();
      expect(byDefault.emails[0].textBody).toBe(`${'a'.repeat(5000)}\n[… 3 more characters: get_email gives the whole text]`);
      expect(byDefault.emails[1].textBody).toBe(family.repeat(250));

      const shorter = await call({ maxBodyChars: 200 });
      expect(shorter.emails[1].textBody).toBe(`${family.repeat(200)}\n[… 50 more characters: get_email gives the whole text]`);
    });

    it('cuts after removing the quotes, and cuts the HTML asked for too', async () => {
      const quoted = `${'b'.repeat(150)}\n\nOn Mon, Alice wrote:\n> ${'c'.repeat(500)}`;
      const call = await threadOf([quoted, 'd'.repeat(300)]);

      const { emails } = await call({ maxBodyChars: 250, includeHtml: true });

      expect(emails[0].textBody).toBe(`${'b'.repeat(150)}\n\n[quoted text removed: includeQuotes: true or get_email gives it]`);
      expect(emails[1].htmlBody).toBe(`${'d'.repeat(250)}\n[… 50 more characters: get_email gives the whole text]`);
    });

    it('sends each mail without its preview, which repeats the start of its body', async () => {
      const call = await threadOf(['Can we meet on Thursday?']);

      const { emails } = await call();

      expect(emails[0].textBody).toBe('Can we meet on Thursday?');
      expect(emails[0]).not.toHaveProperty('preview');
    });
  });

  describe('tool registration', () => {
    it('registers both thread tools', () => {
      expect(registeredTools.has('get_thread')).toBe(true);
      expect(registeredTools.has('get_thread_emails')).toBe(true);
      expect(registeredTools.size).toBe(2);
    });
  });
});
