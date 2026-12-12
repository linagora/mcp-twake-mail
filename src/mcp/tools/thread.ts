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
 * Properties to fetch for full email content in thread context; htmlBody only with includeHtml.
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
  'preview',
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
              text: JSON.stringify(
                {
                  id: thread.id,
                  emailIds: thread.emailIds,
                },
                null,
                2
              ),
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

  // get_thread_emails - retrieve all emails in a thread (THREAD-02)
  server.registerTool(
    'get_thread_emails',
    {
      title: 'Get Thread Emails',
      description: 'Retrieve all emails in a thread with full content, returned in oldest-first order. Their HTML bodies only with includeHtml.',
      inputSchema: {
        threadId: z.string().describe('The unique identifier of the thread'),
        includeHtml: z
          .boolean()
          .default(false)
          .describe('Also return the HTML body (htmlBody) of each email, often several times the size of its text. A mail without a text part has its HTML in textBody anyway.'),
      },
      annotations: THREAD_READ_ANNOTATIONS,
    },
    async ({ threadId, includeHtml }) => {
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
        const emailIds = thread.emailIds;

        // Handle empty thread (no emails)
        if (!emailIds || emailIds.length === 0) {
          logger.debug({ threadId }, 'get_thread_emails success (empty thread)');
          return {
            content: [
              {
                type: 'text' as const,
                text: JSON.stringify(
                  {
                    threadId,
                    emails: [],
                  },
                  null,
                  2
                ),
              },
            ],
          };
        }

        // Step 2: Get all emails in the thread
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

        // Transform emails and maintain order (emailIds from Thread/get is oldest-first per RFC 8621)
        // Create a map for quick lookup by ID
        const emailMap = new Map(emails.map((email) => [email.id, email]));

        // Preserve the order from emailIds (oldest-first)
        const orderedEmails = emailIds
          .map((id) => emailMap.get(id))
          .filter((email): email is NonNullable<typeof email> => email !== undefined)
          .map((email) => transformEmail(email));

        logger.debug({ threadId, emailCount: orderedEmails.length }, 'get_thread_emails success');

        return {
          content: [
            {
              type: 'text' as const,
              text: JSON.stringify(
                {
                  threadId,
                  emails: orderedEmails,
                },
                null,
                2
              ),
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
