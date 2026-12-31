/**
 * Thread MCP tools - get_thread, get_thread_emails.
 * These tools enable AI assistants to navigate email conversations.
 */
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import { errorText, type JmapClient } from '../../jmap/client.js';
import type { Logger } from '../../config/logger.js';
import { transformEmail } from '../../transformers/email.js';
import { bodyRequest } from './email-body.js';
import { labelNames } from './labels.js';
import { threadBody } from './thread-body.js';

/**
 * Common annotations for read-only thread tools.
 */
const THREAD_READ_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
};

/**
 * Properties to fetch for full email content in thread context; htmlBody only with includeHtml. No
 * preview: it repeats the start of the body.
 */
const FULL_EMAIL_PROPERTIES = [
  'id',
  'blobId',
  'threadId',
  'mailboxIds',
  'keywords',
  'from',
  'to',
  'cc',
  'bcc',
  'replyTo',
  'subject',
  'receivedAt',
  'sentAt',
  'hasAttachment',
  'size',
  'bodyValues',
  'textBody',
  'htmlBody',
  'attachments',
] as const;

/**
 * Register thread MCP tools with the server.
 * @param server MCP server instance
 * @param jmapClient JMAP client for API calls
 * @param logger Pino logger
 */
export function registerThreadTools(
  server: McpServer,
  jmapClient: JmapClient,
  logger: Logger
): void {
  // get_thread - retrieve thread by ID (THREAD-01)
  server.registerTool(
    'get_thread',
    {
      title: 'Get Thread',
      description: 'Retrieve a thread by ID, returning the thread ID and list of email IDs in oldest-first order.',
      inputSchema: {
        threadId: z.string().describe('The unique identifier of the thread to retrieve'),
      },
      annotations: THREAD_READ_ANNOTATIONS,
    },
    async ({ threadId }) => {
      logger.debug({ threadId }, 'get_thread called');

      try {
        const [result] = await jmapClient.requestSettled((b) => [
          b.call('Thread/get', { accountId: jmapClient.getPrimaryAccountId(), ids: [threadId] }),
        ]);
        if (!result.ok) {
          logger.error({ error: result.error, threadId }, 'JMAP error in get_thread');
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: `Failed to retrieve thread: ${errorText(result.error)}`,
              },
            ],
          };
        }

        const { list: threads, notFound } = result.value;

        // Check if thread was not found
        if (notFound && notFound.includes(threadId)) {
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: `Thread not found: ${threadId}`,
              },
            ],
          };
        }

        if (!threads || threads.length === 0) {
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: `Thread not found: ${threadId}`,
              },
            ],
          };
        }

        const thread = threads[0];
        logger.debug({ threadId, emailCount: thread.emailIds.length }, 'get_thread success');

        return {
          content: [
            {
              type: 'text' as const,
              text: JSON.stringify({ id: thread.id, emailIds: thread.emailIds }),
            },
          ],
        };
      } catch (error) {
        logger.error({ error, threadId }, 'Exception in get_thread');
        return {
          isError: true,
          content: [
            {
              type: 'text' as const,
              text: `Error retrieving thread: ${errorText(error)}`,
            },
          ],
        };
      }
    }
  );

  // get_thread_emails - retrieve the latest emails of a thread (THREAD-02)
  server.registerTool(
    'get_thread_emails',
    {
      title: 'Get Thread Emails',
      description:
        'Retrieve the emails of a thread, oldest first: the latest limit ones (20 by default), omitted saying how many older ones are left out; get_thread gives the ids of all. Each body comes without the text it quotes from earlier mails, which the thread holds already, unless includeQuotes, and cut after maxBodyChars characters (5000 by default): get_email gives one mail whole. Their HTML bodies only with includeHtml.',
      inputSchema: {
        threadId: z.string().describe('The unique identifier of the thread'),
        includeHtml: z
          .boolean()
          .default(false)
          .describe('Also return the HTML body (htmlBody) of each email, often several times the size of its text. A mail without a text part has its HTML in textBody anyway.'),
        includeQuotes: z
          .boolean()
          .default(false)
          .describe('Keep the text each mail quotes from earlier ones ("> " lines, "On … wrote:" and the original after it, what follows an Outlook separator), which the thread holds already'),
        maxBodyChars: z
          .number()
          .int()
          .min(200)
          .max(100000)
          .default(5000)
          .describe('The most characters of each body, the quotes removed first (200-100000, default 5000): a longer one says how many it leaves out'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .default(20)
          .describe('How many of the latest mails to return (1-100, default 20); omitted says how many older ones are left out'),
      },
      annotations: THREAD_READ_ANNOTATIONS,
    },
    async ({ threadId, includeHtml, includeQuotes, maxBodyChars, limit }) => {
      logger.debug({ threadId }, 'get_thread_emails called');

      try {
        const accountId = jmapClient.getPrimaryAccountId();

        // Step 1: Get thread to retrieve emailIds
        const [threadResult] = await jmapClient.requestSettled((b) => [
          b.call('Thread/get', { accountId, ids: [threadId] }),
        ]);
        if (!threadResult.ok) {
          logger.error({ error: threadResult.error, threadId }, 'JMAP error in get_thread_emails (Thread/get)');
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: `Failed to retrieve thread: ${errorText(threadResult.error)}`,
              },
            ],
          };
        }

        const { list: threads, notFound } = threadResult.value;

        // Check if thread was not found
        if (notFound && notFound.includes(threadId)) {
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: `Thread not found: ${threadId}`,
              },
            ],
          };
        }

        if (!threads || threads.length === 0) {
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: `Thread not found: ${threadId}`,
              },
            ],
          };
        }

        const thread = threads[0];
        const total = thread.emailIds?.length ?? 0;
        // the latest mails, oldest first, as Thread/get gives them (RFC 8621)
        const emailIds = (thread.emailIds ?? []).slice(-limit);
        const omitted = total - emailIds.length;

        // Handle empty thread (no emails)
        if (emailIds.length === 0) {
          logger.debug({ threadId }, 'get_thread_emails success (empty thread)');
          return {
            content: [
              {
                type: 'text' as const,
                text: JSON.stringify({ threadId, total, returned: 0, emails: [] }),
              },
            ],
          };
        }

        // Step 2: Get the latest emails of the thread
        const [emailResult] = await jmapClient.requestSettled((b) => [
          b.call('Email/get', {
            accountId,
            ids: emailIds,
            ...bodyRequest(FULL_EMAIL_PROPERTIES, includeHtml),
            bodyProperties: ['partId', 'blobId', 'type', 'name', 'size'],
          }),
        ]);
        if (!emailResult.ok) {
          logger.error({ error: emailResult.error, threadId }, 'JMAP error in get_thread_emails (Email/get)');
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: `Failed to retrieve thread emails: ${errorText(emailResult.error)}`,
              },
            ],
          };
        }

        const emails = emailResult.value.list || [];
        const labels = await labelNames(jmapClient, logger, emails);

        // Transform emails and maintain order (emailIds from Thread/get is oldest-first per RFC 8621)
        // Create a map for quick lookup by ID
        const emailMap = new Map(emails.map((email) => [email.id, email]));

        // Preserve the order from emailIds (oldest-first)
        const orderedEmails = emailIds
          .map((id) => emailMap.get(id))
          .filter((email): email is NonNullable<typeof email> => email !== undefined)
          .map((email) => {
            const simplified = transformEmail(email, labels);
            // a mail without a text part has its HTML in textBody (RFC 8621)
            const textBodyIsHtml = email.textBody?.[0]?.type?.toLowerCase() === 'text/html';
            if (simplified.textBody !== undefined) {
              simplified.textBody = threadBody(simplified.textBody, { html: textBodyIsHtml, includeQuotes, maxChars: maxBodyChars });
            }
            if (simplified.htmlBody !== undefined) {
              simplified.htmlBody = threadBody(simplified.htmlBody, { html: true, includeQuotes, maxChars: maxBodyChars });
            }
            return simplified;
          });

        logger.debug({ threadId, emailCount: orderedEmails.length }, 'get_thread_emails success');

        return {
          content: [
            {
              type: 'text' as const,
              text: JSON.stringify({
                threadId,
                total,
                returned: orderedEmails.length,
                ...(omitted > 0 ? { omitted } : {}),
                emails: orderedEmails,
              }),
            },
          ],
        };
      } catch (error) {
        logger.error({ error, threadId }, 'Exception in get_thread_emails');
        return {
          isError: true,
          content: [
            {
              type: 'text' as const,
              text: `Error retrieving thread emails: ${errorText(error)}`,
            },
          ],
        };
      }
    }
  );

  logger.debug('Thread tools registered: get_thread, get_thread_emails');
}
