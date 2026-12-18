/**
 * Tests for email MCP tools - get_email, search_emails, get_email_labels.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { registerEmailTools } from './email.js';
import { fakeJmap, type FakeJmap } from '../../jmap/__tests__/fake-jmap.js';
import type { Logger } from '../../config/logger.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

// Mock types
type ToolHandler = (args: Record<string, unknown>) => Promise<{
  content: Array<{ type: string; text: string }>;
  isError?: boolean;
}>;

describe('registerEmailTools', () => {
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
    registerEmailTools(mockServer, jmap.client, mockLogger);
  });

  describe('get_email', () => {
    it('returns transformed email on success', async () => {
      const mockEmail = {
        id: 'email-1',
        blobId: 'blob-1',
        threadId: 'thread-1',
        mailboxIds: { inbox: true },
        keywords: { $seen: true, $flagged: true },
        receivedAt: '2024-01-15T10:00:00Z',
        subject: 'Test Email',
        from: [{ name: 'Sender', email: 'sender@example.com' }],
        to: [{ name: 'Recipient', email: 'recipient@example.com' }],
        preview: 'Email preview text...',
        hasAttachment: false,
        size: 1234,
        textBody: [{ partId: 'part1' }],
        bodyValues: { part1: { value: 'Email body content' } },
      };

      jmap.request.mockResolvedValue({
        methodResponses: [
          ['Email/get', { accountId: 'account-1', list: [mockEmail] }, 'getEmail'],
        ],
      });

      const handler = registeredTools.get('get_email')!;
      const result = await handler({ emailId: 'email-1' });

      expect(result.isError).toBeUndefined();
      const parsed = JSON.parse(result.content[0].text);
      expect(parsed.id).toBe('email-1');
      expect(parsed.isRead).toBe(true);
      expect(parsed.isFlagged).toBe(true);
      expect(parsed.subject).toBe('Test Email');
    });

    it('returns error when email not found', async () => {
      jmap.request.mockResolvedValue({
        methodResponses: [
          ['Email/get', { accountId: 'account-1', list: [], notFound: ['email-nonexistent'] }, 'getEmail'],
        ],
      });

      const handler = registeredTools.get('get_email')!;
      const result = await handler({ emailId: 'email-nonexistent' });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Email not found');
    });

    it('returns error on JMAP error', async () => {
      jmap.request.mockResolvedValue({
        methodResponses: [
          ['error', { type: 'serverError', description: 'Internal server error' }, 'getEmail'],
        ],
      });

      const handler = registeredTools.get('get_email')!;
      const result = await handler({ emailId: 'email-1' });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Failed to retrieve email');
      expect(result.content[0].text).toContain('Internal server error');
    });

    it('handles exception gracefully', async () => {
      jmap.request.mockRejectedValue(new Error('Network error'));

      const handler = registeredTools.get('get_email')!;
      const result = await handler({ emailId: 'email-1' });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Error retrieving email');
      expect(result.content[0].text).toContain('Network error');
    });
  });

  describe('search_emails', () => {
    it('returns list of emails matching filters', async () => {
      const mockEmails = [
        {
          id: 'email-1',
          blobId: 'blob-1',
          threadId: 'thread-1',
          mailboxIds: { inbox: true },
          keywords: { $seen: true },
          receivedAt: '2024-01-15T10:00:00Z',
          subject: 'Test Email 1',
          from: [{ email: 'sender@example.com' }],
          to: [],
          preview: 'Preview 1',
        },
        {
          id: 'email-2',
          blobId: 'blob-2',
          threadId: 'thread-2',
          mailboxIds: { inbox: true },
          keywords: {},
          receivedAt: '2024-01-14T10:00:00Z',
          subject: 'Test Email 2',
          from: [{ email: 'other@example.com' }],
          to: [],
          preview: 'Preview 2',
        },
      ];

      jmap.request.mockResolvedValue({
        methodResponses: [
          ['Email/query', { accountId: 'account-1', ids: ['email-1', 'email-2'], total: 2 }, 'queryEmails'],
          ['Email/get', { accountId: 'account-1', list: mockEmails }, 'getEmails'],
          ['Mailbox/get', { accountId: 'account-1', list: [] }, 'getMailboxNames'],
        ],
      });

      const handler = registeredTools.get('search_emails')!;
      const result = await handler({ mailboxId: 'inbox', limit: 20 });

      expect(result.isError).toBeUndefined();
      const parsed = JSON.parse(result.content[0].text);
      expect(parsed.total).toBe(2);
      expect(parsed.returned).toBe(2);
      expect(parsed.emails).toHaveLength(2);
    });

    it('builds filter with all parameters', async () => {
      jmap.request.mockResolvedValue({
        methodResponses: [
          ['Email/query', { accountId: 'account-1', ids: [], total: 0 }, 'queryEmails'],
          ['Email/get', { accountId: 'account-1', list: [] }, 'getEmails'],
        ],
      });

      const handler = registeredTools.get('search_emails')!;
      await handler({
        mailboxId: 'inbox',
        from: 'sender@example.com',
        to: 'recipient@example.com',
        subject: 'Test',
        text: 'body search',
        before: '2024-01-20T00:00:00Z',
        after: '2024-01-01T00:00:00Z',
        hasAttachment: true,
        unreadOnly: true,
        flagged: true,
        limit: 50,
      });

      expect(jmap.request).toHaveBeenCalled();
      const requestCall = jmap.request.mock.calls[0][0];
      const queryArgs = requestCall[0][1] as Record<string, unknown>;

      expect(queryArgs.filter).toEqual({
        inMailbox: 'inbox',
        from: 'sender@example.com',
        to: 'recipient@example.com',
        subject: 'Test',
        text: 'body search',
        before: '2024-01-20T00:00:00Z',
        after: '2024-01-01T00:00:00Z',
        hasAttachment: true,
        notKeyword: '$seen',
        hasKeyword: '$flagged',
      });
      // a subject search reads the server's matches by chunks, to drop those without its words
      expect(queryArgs.limit).toBe(100);
      // Email/get reads the ids found by the query in the same request
      expect(requestCall[1][1]['#ids']).toEqual({ resultOf: requestCall[0][2], name: 'Email/query', path: '/ids' });
    });

    it('returns error on query failure', async () => {
      jmap.request.mockResolvedValue({
        methodResponses: [
          ['error', { type: 'invalidArguments', description: 'Bad filter' }, 'queryEmails'],
          // a server answers every call: the back-reference to the failed query fails too
          ['error', { type: 'invalidResultReference' }, 'getEmails'],
          ['Mailbox/get', { accountId: 'account-1', list: [] }, 'getMailboxNames'],
        ],
      });

      const handler = registeredTools.get('search_emails')!;
      const result = await handler({ limit: 20 });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Search failed');
    });

    it('returns error on Email/get failure', async () => {
      jmap.request.mockResolvedValue({
        methodResponses: [
          ['Email/query', { accountId: 'account-1', ids: ['email-1'], total: 1 }, 'queryEmails'],
          ['error', { type: 'serverError', description: 'Fetch failed' }, 'getEmails'],
          ['Mailbox/get', { accountId: 'account-1', list: [] }, 'getMailboxNames'],
        ],
      });

      const handler = registeredTools.get('search_emails')!;
      const result = await handler({ limit: 20 });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Failed to fetch email details');
    });

    it('handles exception gracefully', async () => {
      jmap.request.mockRejectedValue(new Error('Connection timeout'));

      const handler = registeredTools.get('search_emails')!;
      const result = await handler({ limit: 20 });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Search error');
      expect(result.content[0].text).toContain('Connection timeout');
    });
  });

  describe('search_emails by participant', () => {
    const EMAIL = {
      id: 'e1',
      blobId: 'b1',
      threadId: 't1',
      mailboxIds: { 'mb-inbox': true },
      keywords: {},
      receivedAt: '2026-11-10T10:00:00Z',
      subject: 'Démonstration',
      from: [{ email: 'bob@x.fr' }],
      to: [{ email: 'me@y' }],
    };
    function answer() {
      jmap.request.mockImplementation(async (calls: [string, Record<string, unknown>, string][]) => ({
        methodResponses: calls.map(([m, , id]) =>
          m === 'Email/query'
            ? [m, { ids: ['e1'], total: 41, position: 20 }, id]
            : m === 'Email/get'
              ? [m, { list: [EMAIL] }, id]
              : [m, { list: [{ id: 'mb-inbox', name: 'Inbox' }] }, id]
        ),
      }));
    }
    type Query = [string, { filter: unknown; position: number; limit: number; calculateTotal: boolean }];

    it('searches a participant in every address, pages with position and names the mailboxes', async () => {
      answer();

      const result = await registeredTools.get('search_emails')!({ participant: 'x.fr', position: 20, limit: 20 });

      expect(result.isError).toBeUndefined();
      const [, query] = jmap.request.mock.calls[0][0][0] as unknown as Query;
      expect(query.filter).toEqual({ operator: 'OR', conditions: [{ from: 'x.fr' }, { to: 'x.fr' }, { cc: 'x.fr' }, { bcc: 'x.fr' }] });
      expect(query.position).toBe(20);
      // one id more than the page, to tell whether more results remain
      expect(query.limit).toBe(21);
      expect(query.calculateTotal).toBe(true);
      const out = JSON.parse(result.content[0].text);
      expect(out).toMatchObject({ total: 41, position: 20, returned: 1, nextPosition: 21 });
      expect(out.emails[0].mailboxNames).toEqual(['Inbox']);
    });

    it('sends dates as UTC dates', async () => {
      answer();

      await registeredTools.get('search_emails')!({ after: '2026-11-10', limit: 20 });

      const [, query] = jmap.request.mock.calls[0][0][0] as unknown as Query;
      expect(query.filter).toEqual({ after: '2026-11-10T00:00:00Z' });
    });

    it('answers a date it cannot read without calling the server', async () => {
      answer();

      const result = await registeredTools.get('search_emails')!({ after: 'mardi', limit: 20 });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('is not a date');
      expect(jmap.request).not.toHaveBeenCalled();
    });
  });

  describe('search_emails by subject', () => {
    type Call = [string, Record<string, unknown>, string];
    /**
     * A server holding these subjects, newest first, that matches every one of them and pages like JMAP:
     * past maxLimit ids, it serves maxLimit and says so (RFC 8620 §5.5)
     */
    function mailbox(subjects: string[], maxLimit = Infinity) {
      const emails = subjects.map((subject, i) => ({
        id: `e${i}`,
        threadId: `t${i}`,
        mailboxIds: { inbox: true },
        keywords: {},
        receivedAt: '2026-11-10T10:00:00Z',
        subject,
        from: [{ email: 'bob@example.com' }],
      }));
      jmap.request.mockImplementation(async (calls: Call[]) => {
        let found: string[] = [];
        return {
          methodResponses: calls.map(([method, args, id]): Call => {
            if (method === 'Email/query') {
              const position = (args.position as number) ?? 0;
              const limit = Math.min(args.limit as number, maxLimit);
              found = emails.slice(position, position + limit).map((email) => email.id);
              return [
                method,
                { ids: found, position, ...(limit < (args.limit as number) ? { limit } : {}), ...(args.calculateTotal ? { total: emails.length } : {}) },
                id,
              ];
            }
            if (method === 'Email/get') return [method, { list: emails.filter((email) => found.includes(email.id)) }, id];
            return [method, { list: [{ id: 'inbox', name: 'Inbox' }] }, id];
          }),
        };
      });
    }
    const search = async (args: Record<string, unknown>) => {
      const result = await registeredTools.get('search_emails')!({ position: 0, limit: 20, ...args });
      expect(result.isError, result.content[0].text).toBeUndefined();
      return JSON.parse(result.content[0].text);
    };
    const subjects = (out: { emails: Array<{ subject: string }> }) => out.emails.map((email) => email.subject);

    it('drops the e-mails the server matched without the words of the subject', async () => {
      mailbox(['[P16] Kickoff', 'PR #163', 'Issue #16', 'Facture 1016001901', 'Re: [P16] Kickoff']);

      const out = await search({ subject: 'P16' });

      expect(subjects(out)).toEqual(['[P16] Kickoff', 'Re: [P16] Kickoff']);
      expect(out).toMatchObject({ position: 0, returned: 2, hasMore: false });
      // the server's count holds the e-mails dropped
      expect(out).not.toHaveProperty('total');
    });

    it('reads on past a page of wrong matches, and says where the next page starts', async () => {
      mailbox([...Array<string>(30).fill('PR #163'), '[P16] A', '[P16] B', '[P16] C']);

      const out = await search({ subject: 'P16', limit: 2 });

      expect(subjects(out)).toEqual(['[P16] A', '[P16] B']);
      // the server's position after B: C comes first on the next page
      expect(out).toMatchObject({ position: 0, returned: 2, hasMore: true, nextPosition: 32 });
      const next = await search({ subject: 'P16', limit: 2, position: out.nextPosition });
      expect(subjects(next)).toEqual(['[P16] C']);
      expect(next).toMatchObject({ hasMore: false });
    });

    it('stops after 500 e-mails read, saying where to read on', async () => {
      mailbox([...Array<string>(150).fill('PR #163'), '[P16] A', ...Array<string>(600).fill('PR #163')]);

      const out = await search({ subject: 'P16' });

      expect(subjects(out)).toEqual(['[P16] A']);
      // the e-mail found past the first chunk has the names of its mailboxes too
      expect(out.emails[0].mailboxNames).toEqual(['Inbox']);
      expect(out).toMatchObject({ returned: 1, hasMore: true, nextPosition: 500 });
      expect(jmap.request).toHaveBeenCalledTimes(5);
    });

    it('reads on when the server serves fewer ids than asked', async () => {
      mailbox([...Array<string>(120).fill('PR #163'), '[P16] A'], 50);

      const out = await search({ subject: 'P16' });

      expect(subjects(out)).toEqual(['[P16] A']);
      expect(out).toMatchObject({ hasMore: false, nextPosition: 121 });
    });

    it('says why nothing comes back when no subject the server matched holds the words', async () => {
      mailbox(['PR #163', 'Issue #16']);

      const out = await search({ subject: 'P16' });

      expect(out).toMatchObject({ returned: 0, hasMore: false, emails: [] });
      expect(out.note).toMatch(/^None of the 2 e-mails the server matched has "P16" in its subject/);
    });

    it('says where to read on when the first 500 hold none', async () => {
      mailbox(Array<string>(600).fill('PR #163'));

      const out = await search({ subject: 'P16' });

      expect(out).toMatchObject({ returned: 0, hasMore: true, nextPosition: 500 });
      expect(out.note).toMatch(/^None of the first 500 e-mails the server matched has "P16" in its subject/);
      expect(out.note).toContain('position: nextPosition');
    });
  });

  describe('get_email_labels', () => {
    it('returns mailbox IDs for an email', async () => {
      jmap.request.mockResolvedValue({
        methodResponses: [
          [
            'Email/get',
            {
              accountId: 'account-1',
              list: [{ id: 'email-1', mailboxIds: { inbox: true, archive: true, trash: false } }],
            },
            'getEmailLabels',
          ],
        ],
      });

      const handler = registeredTools.get('get_email_labels')!;
      const result = await handler({ emailId: 'email-1' });

      expect(result.isError).toBeUndefined();
      const parsed = JSON.parse(result.content[0].text);
      expect(parsed.emailId).toBe('email-1');
      expect(parsed.mailboxIds).toContain('inbox');
      expect(parsed.mailboxIds).toContain('archive');
      expect(parsed.mailboxIds).not.toContain('trash');
    });

    it('returns error when email not found', async () => {
      jmap.request.mockResolvedValue({
        methodResponses: [
          ['Email/get', { accountId: 'account-1', list: [] }, 'getEmailLabels'],
        ],
      });

      const handler = registeredTools.get('get_email_labels')!;
      const result = await handler({ emailId: 'email-nonexistent' });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Email not found');
    });

    it('returns error on JMAP error', async () => {
      jmap.request.mockResolvedValue({
        methodResponses: [
          ['error', { type: 'serverError', description: 'Internal error' }, 'getEmailLabels'],
        ],
      });

      const handler = registeredTools.get('get_email_labels')!;
      const result = await handler({ emailId: 'email-1' });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Failed to get email labels');
    });

    it('handles exception gracefully', async () => {
      jmap.request.mockRejectedValue(new Error('Network failure'));

      const handler = registeredTools.get('get_email_labels')!;
      const result = await handler({ emailId: 'email-1' });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Error getting email labels');
      expect(result.content[0].text).toContain('Network failure');
    });
  });

  describe('tool registration', () => {
    it('registers all email tools', () => {
      expect(registeredTools.has('get_email')).toBe(true);
      expect(registeredTools.has('search_emails')).toBe(true);
      expect(registeredTools.has('get_email_labels')).toBe(true);
      expect(registeredTools.size).toBe(3);
    });
  });
});
