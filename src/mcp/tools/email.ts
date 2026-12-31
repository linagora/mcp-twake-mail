/**
 * Email MCP tools - get_email, search_emails, get_email_labels.
 * These tools enable AI assistants to read and search emails.
 */
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import { errorText, type JmapClient } from '../../jmap/client.js';
import type { Logger } from '../../config/logger.js';
import { labelsOf, transformEmail, transformEmailSummary, type JMAPEmailSummary } from '../../transformers/email.js';
import { bodyRequest } from './email-body.js';
import { labelNames } from './labels.js';
import { buildSearchFilter, subjectMatches } from './search-filter.js';
import type { RequestBuilder } from '@linagora/jmap-client-ts';

/**
 * Common annotations for read-only email tools.
 */
const EMAIL_READ_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
};

/**
 * Properties to fetch for full email content (get_email); htmlBody only with includeHtml.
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
  'messageId',
  'inReplyTo',
  'references',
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
 * Properties to fetch for email summaries (search_emails): what it sends, and the mailboxes and
 * keywords its names and flags come from.
 */
const SUMMARY_EMAIL_PROPERTIES = [
  'id',
  'threadId',
  'mailboxIds',
  'keywords',
  'from',
  'subject',
  'receivedAt',
  'preview',
  'hasAttachment',
] as const;

/** A subject search reads the server's matches by chunks of this many, as some do not hold its words */
const SUBJECT_CHUNK = 100;
/** and this many at most in a call, the page full or not: hasMore and nextPosition then say where to read on */
const SUBJECT_BUDGET = 500;

/** Why a subject search returns nothing though the server matched e-mails, and what to do */
function noSubjectMatch(subject: string, read: number, exhausted: boolean): string {
  const why = `has "${subject}" in its subject (every word, in any order): its search also matches parts of words, left out here.`;
  return exhausted
    ? `None of the ${read} e-mails the server matched ${why} Try other words or other filters (from, participant, after, mailboxId).`
    : `None of the first ${read} e-mails the server matched ${why} Narrow the search with other filters (from, participant, after, mailboxId), or ask again with position: nextPosition to read the next ${SUBJECT_BUDGET}.`;
}

/**
 * Register email MCP tools with the server.
 * @param server MCP server instance
 * @param jmapClient JMAP client for API calls
 * @param logger Pino logger
 */
export function registerEmailTools(
  server: McpServer,
  jmapClient: JmapClient,
  logger: Logger
): void {
  // get_email - retrieve single email by ID with full content (EMAIL-03)
  server.registerTool(
    'get_email',
    {
      title: 'Get Email',
      description: 'Retrieve a single email by ID with full content including body text and attachments. Includes messageId, inReplyTo and references for threading. The HTML body only with includeHtml.',
      inputSchema: {
        emailId: z.string().describe('The unique identifier of the email to retrieve'),
        includeHtml: z
          .boolean()
          .default(false)
          .describe('Also return the HTML body (htmlBody), often several times the size of the text. A mail without a text part has its HTML in textBody anyway.'),
      },
      annotations: EMAIL_READ_ANNOTATIONS,
    },
    async ({ emailId, includeHtml }) => {
      logger.debug({ emailId }, 'get_email called');

      try {
        const [result] = await jmapClient.requestSettled((b) => [
          b.call('Email/get', {
            accountId: jmapClient.getPrimaryAccountId(),
            ids: [emailId],
            ...bodyRequest(FULL_EMAIL_PROPERTIES, includeHtml),
            bodyProperties: ['partId', 'blobId', 'type', 'name', 'size'],
          }),
        ]);
        if (!result.ok) {
          logger.error({ error: result.error, emailId }, 'JMAP error in get_email');
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: `Failed to retrieve email: ${errorText(result.error)}`,
              },
            ],
          };
        }

        const emails = result.value.list;
        if (!emails || emails.length === 0) {
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: `Email not found: ${emailId}`,
              },
            ],
          };
        }

        // Transform JMAP email to SimplifiedEmail
        const email = transformEmail(emails[0], await labelNames(jmapClient, logger, emails));

        logger.debug({ emailId, subject: email.subject }, 'get_email success');

        return {
          content: [
            {
              type: 'text' as const,
              text: JSON.stringify(email),
            },
          ],
        };
      } catch (error) {
        logger.error({ error, emailId }, 'Exception in get_email');
        return {
          isError: true,
          content: [
            {
              type: 'text' as const,
              text: `Error retrieving email: ${errorText(error)}`,
            },
          ],
        };
      }
    }
  );

  // search_emails - search with filters (EMAIL-04)
  server.registerTool(
    'search_emails',
    {
      title: 'Search Emails',
      description:
        'Search emails with filters. Returns a list of matching emails sorted by date (newest first). Each result gives the sender, subject, date, a short preview, whether it is read, flagged or has attachments, and its mailboxes: get_email gives the recipients and the text. hasMore says whether more results remain: narrow the filters (dates, sender, mailbox, words) rather than paging, and ask again with position: nextPosition only when every match is needed. total, the number of matches, comes only when the server counts them, and never with subject. With subject, the e-mails the server matches are read 500 at most per call to keep those whose subject holds every word, so a page may come back short, or empty with a note, while hasMore is true.',
      inputSchema: {
        mailboxId: z.string().optional().describe('Filter to emails in this mailbox'),
        from: z.string().optional().describe('Filter by sender email address or name'),
        to: z.string().optional().describe('Filter by recipient email address or name'),
        cc: z.string().optional().describe('Filter by Cc address or name'),
        bcc: z.string().optional().describe('Filter by Bcc address or name'),
        participant: z
          .string()
          .optional()
          .describe('An address, name or domain found in From, To, Cc or Bcc: all your exchanges with someone, in every mailbox'),
        subject: z
          .string()
          .optional()
          .describe('Words the subject holds, every one, in any order, whatever their case, accents and punctuation; a phrase between quotes stays whole'),
        text: z.string().optional().describe('Full-text search in email body'),
        before: z.string().optional().describe('Filter to emails received before this date (ISO 8601; a date alone is midnight UTC, a time without offset is UTC)'),
        after: z.string().optional().describe('Filter to emails received after this date (ISO 8601; a date alone is midnight UTC, a time without offset is UTC)'),
        hasAttachment: z.boolean().optional().describe('Filter to emails with attachments'),
        unreadOnly: z.boolean().optional().describe('Filter to unread emails only'),
        flagged: z.boolean().optional().describe('Filter to flagged/starred emails only'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .default(20)
          .describe('Maximum number of results (1-100, default 20)'),
        position: z.number().int().min(0).default(0).describe('Index of the first result, to page through more than limit'),
      },
      annotations: EMAIL_READ_ANNOTATIONS,
    },
    async (args) => {
      const { limit, position } = args;
      // The server may match a part of a word: its matches are checked against the words of the subject
      const subject = args.subject?.trim() ? args.subject : undefined;

      logger.debug({ args }, 'search_emails called');

      let filter: Record<string, unknown> | undefined;
      try {
        filter = buildSearchFilter(args);
      } catch (error) {
        return { isError: true, content: [{ type: 'text' as const, text: (error as Error).message }] };
      }

      try {
        const accountId = jmapClient.getPrimaryAccountId();

        // Without a subject, one read of limit + 1 ids tells whether more results remain. With one, the
        // server's matches are read by chunks, keeping those whose subject holds its words, until limit + 1
        // are kept, the server has no more or SUBJECT_BUDGET were read.
        const chunk = subject ? SUBJECT_CHUNK : limit + 1;
        const budget = subject ? SUBJECT_BUDGET : chunk;
        // Use back-reference pattern: Email/query -> Email/get with '#ids'
        const readChunk = (b: RequestBuilder, at: number) => {
          const query = b.call('Email/query', {
            accountId,
            filter,
            sort: [{ property: 'receivedAt', isAscending: false }],
            position: at,
            limit: chunk,
            // the server's count would hold the e-mails a subject search drops
            calculateTotal: !subject,
          });
          return [query, b.call('Email/get', { accountId, '#ids': query.ref('/ids'), properties: SUMMARY_EMAIL_PROPERTIES })] as const;
        };

        // the first chunk, with the names of the mailboxes
        const [firstQuery, firstGet, mailboxResult] = await jmapClient.requestSettled(
          (b) => [...readChunk(b, position), b.call('Mailbox/get', { accountId, properties: ['id', 'name'] })] as const
        );
        // Mailbox names help read the results; without them, the ids stay
        const names = new Map(((mailboxResult.ok ? mailboxResult.value.list : undefined) ?? []).map((m) => [m.id, m.name]));
        // only from the server: the JMAP server of Twake gives none, even when asked for one
        const total = firstQuery.ok && !subject ? firstQuery.value.total : undefined;

        // each kept e-mail with the server position after it
        const kept: Array<{ email: JMAPEmailSummary; nextPosition: number }> = [];
        // where the next read starts: an e-mail deleted since the query takes no place in the next one
        let next = position;
        let read = 0;
        let exhausted = false;
        let chunkResults: readonly [typeof firstQuery, typeof firstGet] = [firstQuery, firstGet];
        for (;;) {
          const [queryResult, getResult] = chunkResults;

          // Check query response
          if (!queryResult.ok) {
            logger.error({ error: queryResult.error }, 'JMAP query error in search_emails');
            return {
              isError: true,
              content: [
                {
                  type: 'text' as const,
                  text: `Search failed: ${errorText(queryResult.error)}`,
                },
              ],
            };
          }

          // Check get response
          if (!getResult.ok) {
            logger.error({ error: getResult.error }, 'JMAP get error in search_emails');
            return {
              isError: true,
              content: [
                {
                  type: 'text' as const,
                  text: `Failed to fetch email details: ${errorText(getResult.error)}`,
                },
              ],
            };
          }

          // in the order of the query (Email/get may answer in another)
          const found = queryResult.value.ids;
          const byId = new Map((getResult.value.list || []).map((email) => [email.id, email]));
          for (const email of found.flatMap((id) => byId.get(id) ?? [])) {
            next += 1;
            if (!subject || subjectMatches(email.subject, subject)) {
              kept.push({ email, nextPosition: next });
            }
          }
          read += found.length;
          // fewer ids than the server serves at most: it has no more (it says its limit when lower than asked)
          exhausted = found.length < (queryResult.value.limit ?? chunk);
          if (kept.length > limit || exhausted || read >= budget) break;
          chunkResults = await jmapClient.requestSettled((b) => readChunk(b, next));
        }

        const page = kept.slice(0, limit);
        const labels = await labelNames(jmapClient, logger, page.map(({ email }) => email));
        // a kept e-mail remains, or the reads stopped before the server had no more
        const hasMore = kept.length > limit || !exhausted;
        // an empty page says why when the server matched e-mails the subject then dropped
        const note = subject && read > 0 && kept.length === 0 ? noSubjectMatch(subject, read, exhausted) : undefined;

        logger.debug({ count: page.length, total }, 'search_emails success');

        return {
          content: [
            {
              type: 'text' as const,
              text: JSON.stringify({
                ...(total !== undefined ? { total } : {}),
                position,
                returned: page.length,
                hasMore,
                // after the last e-mail returned when a kept one remains, else after the last one read
                nextPosition: kept.length > limit ? page[page.length - 1].nextPosition : next,
                ...(note ? { note } : {}),
                emails: page.map(({ email }) => transformEmailSummary(email, names, labels)),
              }),
            },
          ],
        };
      } catch (error) {
        logger.error({ error }, 'Exception in search_emails');
        return {
          isError: true,
          content: [
            {
              type: 'text' as const,
              text: `Search error: ${errorText(error)}`,
            },
          ],
        };
      }
    }
  );

  // get_email_labels - get mailbox IDs for an email (EMAIL-11)
  server.registerTool(
    'get_email_labels',
    {
      title: 'Get Email Labels',
      description: 'Get the list of mailbox IDs (labels/folders) that an email belongs to.',
      inputSchema: {
        emailId: z.string().describe('The unique identifier of the email'),
      },
      annotations: EMAIL_READ_ANNOTATIONS,
    },
    async ({ emailId }) => {
      logger.debug({ emailId }, 'get_email_labels called');

      try {
        const [result] = await jmapClient.requestSettled((b) => [
          b.call('Email/get', {
            accountId: jmapClient.getPrimaryAccountId(),
            ids: [emailId],
            properties: ['id', 'mailboxIds', 'keywords'],
          }),
        ]);
        if (!result.ok) {
          logger.error({ error: result.error, emailId }, 'JMAP error in get_email_labels');
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: `Failed to get email labels: ${errorText(result.error)}`,
              },
            ],
          };
        }

        const emails = result.value.list;
        if (!emails || emails.length === 0) {
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: `Email not found: ${emailId}`,
              },
            ],
          };
        }

        // Extract mailbox IDs from the JMAP response
        const mailboxIds = Object.entries(emails[0].mailboxIds)
          .filter(([, isInMailbox]) => isInMailbox)
          .map(([mailboxId]) => mailboxId);
        const labels = labelsOf(emails[0].keywords, await labelNames(jmapClient, logger, emails));

        logger.debug({ emailId, mailboxCount: mailboxIds.length }, 'get_email_labels success');

        return {
          content: [
            {
              type: 'text' as const,
              text: JSON.stringify({ emailId, ...labels, mailboxIds }),
            },
          ],
        };
      } catch (error) {
        logger.error({ error, emailId }, 'Exception in get_email_labels');
        return {
          isError: true,
          content: [
            {
              type: 'text' as const,
              text: `Error getting email labels: ${errorText(error)}`,
            },
          ],
        };
      }
    }
  );

  logger.debug('Email tools registered: get_email, search_emails, get_email_labels');
}
