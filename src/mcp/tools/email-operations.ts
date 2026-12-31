/**
 * Email write operation MCP tools for managing emails via JMAP.
 * Tools: mark_as_read, mark_as_unread, delete_email, move_email, add_label, remove_label, create_draft.
 * These tools enable AI assistants to modify email status, organize emails, and create drafts.
 */
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import type { Email, EmailBodyPart, EmailCreate, PatchObject } from '@linagora/jmap-client-ts';
import { errorText, type JmapClient } from '../../jmap/client.js';
import type { Logger } from '../../config/logger.js';
import type { SignatureContent } from '../../signature/index.js';
import { buildDraftBody } from './draft-body.js';
import { defaultFirst, identitiesOrNone, inOrder, signatureOf } from './identities.js';
import { labelChange, labelInputs } from './labels.js';
import { findQuote, quoteAgain } from './quote.js';
import { approverFor } from '../approval.js';
import { describeOriginal, ORIGINAL_PROPERTIES, originalNotFound, threadingHeaders, type Original } from './reply.js';
import { draftFiles, promptFiles, uploadFiles, type DraftFileOptions, type LocalFile } from './files.js';

/**
 * An Email/set creation built field by field (and shown as is in the approval prompt). Not typed
 * as EmailCreate: its addresses require `name` and its body parts a non-null `partId`/`blobId`,
 * where JMAP servers take `{ email }` alone and the parts read back from a draft.
 */
type DraftCreate = Record<string, unknown>;
const asEmailCreate = (draft: DraftCreate) => draft as unknown as EmailCreate;

/**
 * Common annotations for non-destructive write operations.
 */
const EMAIL_WRITE_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
};

/**
 * Annotations for destructive operations (delete).
 */
const EMAIL_DESTRUCTIVE_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: true,
};

/**
 * Annotations for create operations (not idempotent - each call creates new item).
 */
const EMAIL_CREATE_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: true,
};

/**
 * Annotations for send operations (not idempotent - sends email).
 */
const EMAIL_SEND_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: true,
};

/**
 * Register email operation MCP tools with the server.
 * @param server MCP server instance
 * @param jmapClient JMAP client for API calls
 * @param logger Pino logger
 */
export function registerEmailOperationTools(
  server: McpServer,
  jmapClient: JmapClient,
  logger: Logger,
  signatureContent?: SignatureContent,
  fileOptions?: DraftFileOptions
): void {
  // mark_as_read - set $seen keyword (EMAIL-06)
  server.registerTool(
    'mark_as_read',
    {
      title: 'Mark Email as Read',
      description: 'Mark an email as read by setting the $seen keyword.',
      inputSchema: {
        emailId: z.string().describe('The unique identifier of the email to mark as read'),
      },
      annotations: EMAIL_WRITE_ANNOTATIONS,
    },
    async ({ emailId }) => {
      logger.debug({ emailId }, 'mark_as_read called');
      const refused = await approverFor(server).gate('mark_as_read', async () => ({ action: 'mark_as_read', details: [['email', await approverFor(server).emails(jmapClient, [emailId])]] }));
      if (refused) return refused;

      try {
        const accountId = jmapClient.getPrimaryAccountId();
        const [result] = await jmapClient.requestSettled((b) => [b.call('Email/set', {
              accountId,
              update: {
                [emailId]: {
                  'keywords/$seen': true,
                },
              },
            })]);
        if (!result.ok) {
          logger.error({ error: result.error, emailId }, 'JMAP error in mark_as_read');
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: `Failed to mark email as read: ${errorText(result.error)}`,
              },
            ],
          };
        }

        const setResponse = result.value;
        if (setResponse.notUpdated?.[emailId]) {
          const error = setResponse.notUpdated[emailId];
          logger.error({ error, emailId }, 'Email/set notUpdated in mark_as_read');
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: `Failed to mark email as read: ${error.type} - ${error.description || ''}`,
              },
            ],
          };
        }

        logger.debug({ emailId }, 'mark_as_read success');
        return {
          content: [
            {
              type: 'text' as const,
              text: JSON.stringify({ success: true, emailId, marked: 'read' }),
            },
          ],
        };
      } catch (error) {
        logger.error({ error, emailId }, 'Exception in mark_as_read');
        return {
          isError: true,
          content: [
            {
              type: 'text' as const,
              text: `Error marking email as read: ${errorText(error)}`,
            },
          ],
        };
      }
    }
  );

  // mark_as_unread - remove $seen keyword (EMAIL-07)
  server.registerTool(
    'mark_as_unread',
    {
      title: 'Mark Email as Unread',
      description: 'Mark an email as unread by removing the $seen keyword.',
      inputSchema: {
        emailId: z.string().describe('The unique identifier of the email to mark as unread'),
      },
      annotations: EMAIL_WRITE_ANNOTATIONS,
    },
    async ({ emailId }) => {
      logger.debug({ emailId }, 'mark_as_unread called');
      const refused = await approverFor(server).gate('mark_as_unread', async () => ({ action: 'mark_as_unread', details: [['email', await approverFor(server).emails(jmapClient, [emailId])]] }));
      if (refused) return refused;

      try {
        const accountId = jmapClient.getPrimaryAccountId();
        const [result] = await jmapClient.requestSettled((b) => [b.call('Email/set', {
              accountId,
              update: {
                [emailId]: {
                  'keywords/$seen': null,
                },
              },
            })]);
        if (!result.ok) {
          logger.error({ error: result.error, emailId }, 'JMAP error in mark_as_unread');
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: `Failed to mark email as unread: ${errorText(result.error)}`,
              },
            ],
          };
        }

        const setResponse = result.value;
        if (setResponse.notUpdated?.[emailId]) {
          const error = setResponse.notUpdated[emailId];
          logger.error({ error, emailId }, 'Email/set notUpdated in mark_as_unread');
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: `Failed to mark email as unread: ${error.type} - ${error.description || ''}`,
              },
            ],
          };
        }

        logger.debug({ emailId }, 'mark_as_unread success');
        return {
          content: [
            {
              type: 'text' as const,
              text: JSON.stringify({ success: true, emailId, marked: 'unread' }),
            },
          ],
        };
      } catch (error) {
        logger.error({ error, emailId }, 'Exception in mark_as_unread');
        return {
          isError: true,
          content: [
            {
              type: 'text' as const,
              text: `Error marking email as unread: ${errorText(error)}`,
            },
          ],
        };
      }
    }
  );

  // delete_email - move to Trash or permanently destroy (EMAIL-05)
  server.registerTool(
    'delete_email',
    {
      title: 'Delete Email',
      description:
        'Delete an email. By default moves to Trash. Use permanent=true to permanently destroy.',
      inputSchema: {
        emailId: z.string().describe('The unique identifier of the email to delete'),
        permanent: z
          .boolean()
          .default(false)
          .describe('If true, permanently destroy the email. Default: false (move to Trash)'),
      },
      annotations: EMAIL_DESTRUCTIVE_ANNOTATIONS,
    },
    async ({ emailId, permanent }) => {
      logger.debug({ emailId, permanent }, 'delete_email called');
      const refused = await approverFor(server).gate('delete_email', async () => ({ action: permanent ? 'delete_email_permanently' : 'delete_email', details: [['email', await approverFor(server).emails(jmapClient, [emailId])]] }));
      if (refused) return refused;

      try {
        const accountId = jmapClient.getPrimaryAccountId();

        if (permanent) {
          // Permanent delete using destroy
          const [result] = await jmapClient.requestSettled((b) => [b.call('Email/set', {
                accountId,
                destroy: [emailId],
              })]);
          if (!result.ok) {
            logger.error({ error: result.error, emailId }, 'JMAP error in delete_email (permanent)');
            return {
              isError: true,
              content: [
                {
                  type: 'text' as const,
                  text: `Failed to delete email: ${errorText(result.error)}`,
                },
              ],
            };
          }

          const setResponse = result.value;
          if (setResponse.notDestroyed?.[emailId]) {
            const error = setResponse.notDestroyed[emailId];
            logger.error({ error, emailId }, 'Email/set notDestroyed in delete_email');
            return {
              isError: true,
              content: [
                {
                  type: 'text' as const,
                  text: `Failed to delete email: ${error.type} - ${error.description || ''}`,
                },
              ],
            };
          }

          logger.debug({ emailId }, 'delete_email (permanent) success');
          return {
            content: [
              {
                type: 'text' as const,
                text: JSON.stringify({ success: true, emailId, action: 'permanently_deleted' }),
              },
            ],
          };
        } else {
          // Move to Trash
          // First find Trash mailbox
          const [queryResult] = await jmapClient.requestSettled((b) => [b.call('Mailbox/query', {
                accountId,
                filter: { role: 'trash' },
              })]);
          if (!queryResult.ok) {
            logger.error({ error: queryResult.error }, 'JMAP error finding Trash mailbox');
            return {
              isError: true,
              content: [
                {
                  type: 'text' as const,
                  text: 'Failed to find Trash mailbox',
                },
              ],
            };
          }

          const trashIds = queryResult.value.ids;
          if (!trashIds || trashIds.length === 0) {
            // No Trash mailbox, fall back to permanent delete
            logger.warn({ emailId }, 'No Trash mailbox found, performing permanent delete');

            const [destroyResult] = await jmapClient.requestSettled((b) => [b.call('Email/set', {
                  accountId,
                  destroy: [emailId],
                })]);
            if (!destroyResult.ok) {
              logger.error(
                { error: destroyResult.error, emailId },
                'JMAP error in delete_email (fallback)'
              );
              return {
                isError: true,
                content: [
                  {
                    type: 'text' as const,
                    text: `Failed to delete email: ${errorText(destroyResult.error)}`,
                  },
                ],
              };
            }

            const destroySetResponse = destroyResult.value;
            if (destroySetResponse.notDestroyed?.[emailId]) {
              const error = destroySetResponse.notDestroyed[emailId];
              logger.error({ error, emailId }, 'Email/set notDestroyed in delete_email (fallback)');
              return {
                isError: true,
                content: [
                  {
                    type: 'text' as const,
                    text: `Failed to delete email: ${error.type} - ${error.description || ''}`,
                  },
                ],
              };
            }

            return {
              content: [
                {
                  type: 'text' as const,
                  text: JSON.stringify({ success: true, emailId, action: 'permanently_deleted' }),
                },
              ],
            };
          }

          const trashMailboxId = trashIds[0];

          // Move to Trash (replace all mailboxIds with just Trash)
          const [moveResult] = await jmapClient.requestSettled((b) => [b.call('Email/set', {
                accountId,
                update: {
                  [emailId]: {
                    mailboxIds: { [trashMailboxId]: true },
                  },
                },
              })]);
          if (!moveResult.ok) {
            logger.error({ error: moveResult.error, emailId }, 'JMAP error in delete_email (move)');
            return {
              isError: true,
              content: [
                {
                  type: 'text' as const,
                  text: `Failed to move email to Trash: ${errorText(moveResult.error)}`,
                },
              ],
            };
          }

          const moveSetResponse = moveResult.value;
          if (moveSetResponse.notUpdated?.[emailId]) {
            const error = moveSetResponse.notUpdated[emailId];
            logger.error({ error, emailId }, 'Email/set notUpdated in delete_email (move)');
            return {
              isError: true,
              content: [
                {
                  type: 'text' as const,
                  text: `Failed to move email to Trash: ${error.type} - ${error.description || ''}`,
                },
              ],
            };
          }

          logger.debug({ emailId, trashMailboxId }, 'delete_email (move to Trash) success');
          return {
            content: [
              {
                type: 'text' as const,
                text: JSON.stringify({ success: true, emailId, action: 'moved_to_trash' }),
              },
            ],
          };
        }
      } catch (error) {
        logger.error({ error, emailId }, 'Exception in delete_email');
        return {
          isError: true,
          content: [
            {
              type: 'text' as const,
              text: `Error deleting email: ${errorText(error)}`,
            },
          ],
        };
      }
    }
  );

  // move_email - move email to a different mailbox (EMAIL-08)
  server.registerTool(
    'move_email',
    {
      title: 'Move Email',
      description: 'Move an email to a different mailbox. This replaces all current mailbox associations.',
      inputSchema: {
        emailId: z.string().describe('The unique identifier of the email to move'),
        targetMailboxId: z.string().describe('The ID of the mailbox to move the email to'),
      },
      annotations: EMAIL_WRITE_ANNOTATIONS,
    },
    async ({ emailId, targetMailboxId }) => {
      logger.debug({ emailId, targetMailboxId }, 'move_email called');
      const refused = await approverFor(server).gate('move_email', async () => ({ action: 'move_email', details: [['email', await approverFor(server).emails(jmapClient, [emailId])], ['destination', await approverFor(server).mailbox(jmapClient, targetMailboxId)]] }));
      if (refused) return refused;

      try {
        const accountId = jmapClient.getPrimaryAccountId();
        const [result] = await jmapClient.requestSettled((b) => [b.call('Email/set', {
              accountId,
              update: {
                [emailId]: {
                  mailboxIds: { [targetMailboxId]: true },
                },
              },
            })]);
        if (!result.ok) {
          logger.error({ error: result.error, emailId }, 'JMAP error in move_email');
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: `Failed to move email: ${errorText(result.error)}`,
              },
            ],
          };
        }

        const setResponse = result.value;
        if (setResponse.notUpdated?.[emailId]) {
          const error = setResponse.notUpdated[emailId];
          logger.error({ error, emailId }, 'Email/set notUpdated in move_email');
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: `Failed to move email: ${error.type} - ${error.description || ''}`,
              },
            ],
          };
        }

        logger.debug({ emailId, targetMailboxId }, 'move_email success');
        return {
          content: [
            {
              type: 'text' as const,
              text: JSON.stringify({ success: true, emailId, targetMailboxId }),
            },
          ],
        };
      } catch (error) {
        logger.error({ error, emailId }, 'Exception in move_email');
        return {
          isError: true,
          content: [
            {
              type: 'text' as const,
              text: `Error moving email: ${errorText(error)}`,
            },
          ],
        };
      }
    }
  );

  // add_label - add a label, or a mailbox, to an email without removing existing ones (EMAIL-09)
  server.registerTool(
    'add_label',
    {
      title: 'Add Label to Email',
      description: 'Add a label to an email, by its name: the email stays in its folder, with its other labels.',
      inputSchema: {
        emailId: z.string().describe('The unique identifier of the email'),
        ...labelInputs('the ID of a folder to add the email to'),
      },
      annotations: EMAIL_WRITE_ANNOTATIONS,
    },
    async ({ emailId, label, mailboxId }) => {
      logger.debug({ emailId, label, mailboxId }, 'add_label called');
      const change = await labelChange(server, jmapClient, { label, mailboxId }, true);
      if ('isError' in change) return change;
      const refused = await approverFor(server).gate('add_label', async () => ({ action: 'add_label', details: [['email', await approverFor(server).emails(jmapClient, [emailId])], ['label', await change.shown()]] }));
      if (refused) return refused;

      try {
        const accountId = jmapClient.getPrimaryAccountId();
        const [result] = await jmapClient.requestSettled((b) => [b.call('Email/set', { accountId, update: { [emailId]: change.patch } })]);
        if (!result.ok) {
          logger.error({ error: result.error, emailId }, 'JMAP error in add_label');
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: `Failed to add label: ${errorText(result.error)}`,
              },
            ],
          };
        }

        const setResponse = result.value;
        if (setResponse.notUpdated?.[emailId]) {
          const error = setResponse.notUpdated[emailId];
          logger.error({ error, emailId }, 'Email/set notUpdated in add_label');
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: `Failed to add label: ${error.type} - ${error.description || ''}`,
              },
            ],
          };
        }

        logger.debug({ emailId, label, mailboxId }, 'add_label success');
        return {
          content: [
            {
              type: 'text' as const,
              text: JSON.stringify({ success: true, emailId, addedLabel: change.label, addedMailboxId: mailboxId }),
            },
          ],
        };
      } catch (error) {
        logger.error({ error, emailId }, 'Exception in add_label');
        return {
          isError: true,
          content: [
            {
              type: 'text' as const,
              text: `Error adding label: ${errorText(error)}`,
            },
          ],
        };
      }
    }
  );

  // remove_label - remove a label, or a mailbox, from an email (EMAIL-10)
  server.registerTool(
    'remove_label',
    {
      title: 'Remove Label from Email',
      description: 'Remove a label from an email, by its name: the email stays in its folder, with its other labels.',
      inputSchema: {
        emailId: z.string().describe('The unique identifier of the email'),
        ...labelInputs('the ID of a folder to take the email out of; the email must stay in one at least'),
      },
      annotations: EMAIL_WRITE_ANNOTATIONS,
    },
    async ({ emailId, label, mailboxId }) => {
      logger.debug({ emailId, label, mailboxId }, 'remove_label called');
      const change = await labelChange(server, jmapClient, { label, mailboxId }, false);
      if ('isError' in change) return change;
      const refused = await approverFor(server).gate('remove_label', async () => ({ action: 'remove_label', details: [['email', await approverFor(server).emails(jmapClient, [emailId])], ['label', await change.shown()]] }));
      if (refused) return refused;

      try {
        const accountId = jmapClient.getPrimaryAccountId();
        const [result] = await jmapClient.requestSettled((b) => [b.call('Email/set', { accountId, update: { [emailId]: change.patch } })]);
        if (!result.ok) {
          logger.error({ error: result.error, emailId }, 'JMAP error in remove_label');
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: `Failed to remove label: ${errorText(result.error)}`,
              },
            ],
          };
        }

        const setResponse = result.value;
        if (setResponse.notUpdated?.[emailId]) {
          const error = setResponse.notUpdated[emailId];
          logger.error({ error, emailId }, 'Email/set notUpdated in remove_label');
          // Handle the case where email only has one mailbox
          if (mailboxId && error.type === 'invalidProperties') {
            return {
              isError: true,
              content: [
                {
                  type: 'text' as const,
                  text: 'Cannot remove label: email must belong to at least one mailbox',
                },
              ],
            };
          }
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: `Failed to remove label: ${error.type} - ${error.description || ''}`,
              },
            ],
          };
        }

        logger.debug({ emailId, label, mailboxId }, 'remove_label success');
        return {
          content: [
            {
              type: 'text' as const,
              text: JSON.stringify({ success: true, emailId, removedLabel: change.label, removedMailboxId: mailboxId }),
            },
          ],
        };
      } catch (error) {
        logger.error({ error, emailId }, 'Exception in remove_label');
        return {
          isError: true,
          content: [
            {
              type: 'text' as const,
              text: `Error removing label: ${errorText(error)}`,
            },
          ],
        };
      }
    }
  );

  // create_draft - create a new draft email (EMAIL-12)
  server.registerTool(
    'create_draft',
    {
      title: 'Create Draft Email',
      description:
        'Create a new draft email in the Drafts mailbox for later editing or sending. ' +
        'Write body in Markdown: the draft is formatted (HTML), with this same text for the mail apps that show plain text. ' +
        'The configured signature is appended automatically: do not add it yourself.',
      inputSchema: {
        to: z.array(z.string().email()).optional().describe('Recipient email addresses'),
        cc: z.array(z.string().email()).optional().describe('CC email addresses'),
        bcc: z.array(z.string().email()).optional().describe('BCC email addresses'),
        subject: z.string().optional().describe('Email subject'),
        body: z.string().optional().describe('Text of the email, in Markdown (without signature)'),
        htmlBody: z.string().optional().describe('HTML fragment, to replace the one made from body (without signature, no <html>/<body> wrapper)'),
        signature: z.boolean().optional().describe('Append the configured signature (default true); false only when the user asks for an e-mail without it'),
        inReplyTo: z.string().optional().describe('Message-ID of the email being replied to (with or without angle brackets)'),
        replyToEmailId: z
          .string()
          .optional()
          .describe('ID of the e-mail this draft answers: its Message-ID and references are filled in (use instead of inReplyTo)'),
        attachments: z
          .array(z.string().min(1))
          .max(20)
          .optional()
          .describe('Files to attach: paths inside the upload folder (JMAP_UPLOAD_DIR, by default the Uploads folder inside the download folder), relative to it or absolute'),
      },
      annotations: EMAIL_CREATE_ANNOTATIONS,
    },
    async ({ to, cc, bcc, subject, body, htmlBody, signature, inReplyTo, replyToEmailId, attachments }) => {
      logger.debug(
        { to, cc, bcc, subject, hasBody: !!body, hasHtmlBody: !!htmlBody, signature, inReplyTo, replyToEmailId },
        'create_draft called'
      );

      if (inReplyTo && replyToEmailId) {
        return {
          isError: true,
          content: [
            {
              type: 'text' as const,
              text: 'Pass either inReplyTo or replyToEmailId, not both: replyToEmailId fills inReplyTo from the e-mail itself.',
            },
          ],
        };
      }

      try {
        const accountId = jmapClient.getPrimaryAccountId();

        // Check the files first: nothing is read from the server or uploaded for a file that cannot go
        let files: LocalFile[] = [];
        if (attachments?.length) {
          try {
            files = await draftFiles(await jmapClient.getSession(), fileOptions, attachments);
          } catch (error) {
            return { isError: true, content: [{ type: 'text' as const, text: (error as Error).message }] };
          }
        }

        // Get Drafts mailbox first (doesn't need submission capability), and the e-mail answered if any
        let originalGet: Promise<Original | undefined> = Promise.resolve(undefined);
        const [getResult] = await jmapClient.requestSettled((b) => {
          const mailboxes = b.call('Mailbox/get', { accountId, properties: ['id', 'role'] });
          if (replyToEmailId) {
            // refused or missing: reported as not found below
            originalGet = Promise.resolve(b.call('Email/get', { accountId, ids: [replyToEmailId], properties: ORIGINAL_PROPERTIES })).then(
              (got) => got.list[0],
              () => undefined
            );
          }
          return [mailboxes];
        });

        let original: Original | undefined;
        if (replyToEmailId) {
          original = await originalGet;
          if (!original) {
            return {
              isError: true,
              content: [{ type: 'text' as const, text: originalNotFound(replyToEmailId) }],
            };
          }
        }

        // Asked separately (needs submission capability): without an identity, the draft has no from field
        const identities = await identitiesOrNone(jmapClient, logger);
        const identity = identities.at(0);
        const signed = signatureContent ?? signatureOf(identities);
        if (!getResult.ok) {
          logger.error({ error: getResult.error }, 'JMAP error getting mailboxes');
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: 'Failed to get mailboxes',
              },
            ],
          };
        }

        const mailboxes = getResult.value.list;
        const draftsMailbox = mailboxes.find((mb) => mb.role === 'drafts');
        if (!draftsMailbox) {
          logger.error({}, 'No Drafts mailbox found');
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: 'No Drafts mailbox found. Cannot create draft.',
              },
            ],
          };
        }

        const draftsMailboxId = draftsMailbox.id;

        // Build email create object
        // Use textBody instead of bodyStructure for better server compatibility
        const emailCreate: DraftCreate = {
          mailboxIds: { [draftsMailboxId]: true },
          keywords: { '$draft': true, '$seen': true },
          subject: subject || '',
          ...buildDraftBody({
            body,
            htmlBody,
            signature: signed,
            includeSignature: signature !== false,
          }),
        };

        // Set from field using identity (if available)
        if (identity) {
          emailCreate.from = [{ email: identity.email, name: identity.name }];
        }

        // Add optional address fields
        if (to && to.length > 0) {
          emailCreate.to = to.map((email) => ({ email }));
        }
        if (cc && cc.length > 0) {
          emailCreate.cc = cc.map((email) => ({ email }));
        }
        if (bcc && bcc.length > 0) {
          emailCreate.bcc = bcc.map((email) => ({ email }));
        }
        if (original) {
          const headers = threadingHeaders(original);
          if (headers.inReplyTo.length) emailCreate.inReplyTo = headers.inReplyTo;
          if (headers.references.length) emailCreate.references = headers.references;
        } else if (inReplyTo) {
          const msgId = inReplyTo.trim().replace(/^<|>$/g, '');
          emailCreate.inReplyTo = [msgId];
          emailCreate.references = [msgId];
        }

        // Create the draft
        const refused = await approverFor(server).gate('create_draft', async () => ({
          action: 'create_draft',
          details: [
            ...approverFor(server).message(files.length ? { ...emailCreate, attachments: promptFiles(files) } : emailCreate, { signature: signed }),
            ['in_reply_to', original ? describeOriginal(original) : inReplyTo],
          ],
        }));
        if (refused) return refused;
        if (files.length) emailCreate.attachments = await uploadFiles(jmapClient, files);
        const [createResult] = await jmapClient.requestSettled((b) => [b.call('Email/set', {
              accountId,
              create: {
                draft: asEmailCreate(emailCreate),
              },
            })]);
        if (!createResult.ok) {
          logger.error({ error: createResult.error }, 'JMAP error in create_draft');
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: `Failed to create draft: ${errorText(createResult.error)}`,
              },
            ],
          };
        }

        const setResponse = createResult.value;
        if (setResponse.notCreated?.draft) {
          const error = setResponse.notCreated.draft;
          logger.error({ error }, 'Email/set notCreated in create_draft');
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: `Failed to create draft: ${error.type} - ${error.description || ''}`,
              },
            ],
          };
        }

        const created = setResponse.created?.draft;
        if (!created) {
          logger.error({}, 'No created draft in response');
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: 'Failed to create draft: no created email in response',
              },
            ],
          };
        }

        logger.debug({ draftId: created.id, threadId: created.threadId }, 'create_draft success');
        return {
          content: [
            {
              type: 'text' as const,
              text: JSON.stringify({ success: true, draftId: created.id, threadId: created.threadId }),
            },
          ],
        };
      } catch (error) {
        logger.error({ error }, 'Exception in create_draft');
        return {
          isError: true,
          content: [
            {
              type: 'text' as const,
              text: `Error creating draft: ${errorText(error)}`,
            },
          ],
        };
      }
    }
  );

  // update_draft - modify an existing draft email (DRAFT-01)
  server.registerTool(
    'update_draft',
    {
      title: 'Update Draft Email',
      description: 'Update an existing draft email: subject, body (in Markdown, without signature: the configured signature is added) or recipients. The draft is replaced by a new one (JMAP e-mails are immutable): use the returned draftId afterwards. Supports optimistic concurrency control via ifInState.',
      inputSchema: {
        draftId: z.string().describe('The unique identifier of the draft email to update'),
        subject: z.string().optional().describe('New subject line'),
        body: z.string().optional().describe('New text of the email, in Markdown'),
        to: z.array(z.string().email()).optional().describe('New recipient list'),
        cc: z.array(z.string().email()).optional().describe('New CC list'),
        bcc: z.array(z.string().email()).optional().describe('New BCC list'),
        attachments: z
          .array(z.string().min(1))
          .max(20)
          .optional()
          .describe('Files to add to the draft: paths inside the upload folder (JMAP_UPLOAD_DIR, by default the Uploads folder inside the download folder), relative to it or absolute'),
        removeAttachments: z.array(z.string()).optional().describe('Names of attachments to remove from the draft'),
        ifInState: z.string().optional().describe('Optional state for optimistic concurrency control (prevents overwriting concurrent edits)'),
      },
      annotations: EMAIL_WRITE_ANNOTATIONS,
    },
    async ({ draftId, subject, body, to, cc, bcc, attachments, removeAttachments, ifInState }) => {
      logger.debug({ draftId, subject, hasBody: !!body, to, cc, bcc, attachments, removeAttachments, ifInState }, 'update_draft called');

      try {
        const changed = [
          subject !== undefined && 'subject',
          body !== undefined && 'body',
          to !== undefined && 'to',
          cc !== undefined && 'cc',
          bcc !== undefined && 'bcc',
          (attachments?.length || removeAttachments?.length) && 'attachments',
        ].filter(Boolean) as string[];
        if (changed.length === 0) {
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: 'No fields to update. Please provide at least one field: subject, body, to, cc, bcc, attachments or removeAttachments.',
              },
            ],
          };
        }

        // JMAP e-mails are immutable except keywords and mailboxes (RFC 8621 §4.6): a draft is changed
        // by creating its new version and destroying the old one, in one request.
        const accountId = jmapClient.getPrimaryAccountId();
        let files: LocalFile[] = [];
        if (attachments?.length) {
          try {
            files = await draftFiles(await jmapClient.getSession(), fileOptions, attachments);
          } catch (error) {
            return { isError: true, content: [{ type: 'text' as const, text: (error as Error).message }] };
          }
        }
        const [got] = await jmapClient.requestSettled((b) => [b.call('Email/get', {
              accountId,
              ids: [draftId],
              properties: ['from', 'to', 'cc', 'bcc', 'replyTo', 'subject', 'threadId', 'inReplyTo', 'references', 'mailboxIds', 'keywords', 'textBody', 'htmlBody', 'bodyValues', 'attachments'],
              fetchAllBodyValues: true,
            })]);
        const draft = got.ok ? got.value.list[0] : undefined;
        if (!draft) {
          return { isError: true, content: [{ type: 'text' as const, text: 'Draft not found. It may have been deleted or sent.' }] };
        }
        if (draft.keywords?.$draft !== true) {
          return { isError: true, content: [{ type: 'text' as const, text: 'This e-mail is not a draft: only drafts can be updated.' }] };
        }
        const values = (draft.bodyValues ?? {}) as Record<string, { value: string }>;
        const partOf = (parts: EmailBodyPart[] | undefined, type: string) => {
          const p = parts?.find((x) => x.type === type);
          return p?.partId ? values[p.partId]?.value : undefined;
        };
        const oldText = partOf(draft.textBody, 'text/plain');
        const hasSignature = oldText === undefined || /\n-- \n/.test(oldText.replace(/\r\n/g, '\n'));
        const signature = hasSignature ? (signatureContent ?? signatureOf(await identitiesOrNone(jmapClient, logger), draft.from?.[0]?.email)) : undefined;

        const part = (p: EmailBodyPart) => ({ partId: p.partId, type: p.type });
        const replacement: DraftCreate = {
          mailboxIds: draft.mailboxIds,
          keywords: draft.keywords,
          from: draft.from,
          subject: subject ?? draft.subject ?? '',
        };
        const recipients = (list: string[] | undefined, current: unknown) => (list !== undefined ? list.map((email) => ({ email })) : current);
        for (const [key, value] of [
          ['to', recipients(to, draft.to)],
          ['cc', recipients(cc, draft.cc)],
          ['bcc', recipients(bcc, draft.bcc)],
          ['replyTo', draft.replyTo],
          ['inReplyTo', draft.inReplyTo],
          ['references', draft.references],
        ] as const) {
          if (Array.isArray(value) && value.length) replacement[key] = value;
        }
        if (body !== undefined) {
          // Keep what the new body does not replace: the quote of a reply draft, and no signature if it had none
          Object.assign(replacement, buildDraftBody({ body, signature, quote: findQuote(oldText, partOf(draft.htmlBody, 'text/html')) }));
        } else {
          const parts = [...(draft.textBody ?? []), ...(draft.htmlBody ?? [])] as { partId?: string }[];
          replacement.bodyValues = Object.fromEntries(parts.filter((p) => p.partId && values[p.partId]).map((p) => [p.partId, { value: values[p.partId!].value }]));
          if (draft.textBody?.length) replacement.textBody = draft.textBody.map(part);
          if (draft.htmlBody?.length) replacement.htmlBody = draft.htmlBody.map(part);
        }
        let remaining: EmailBodyPart[] = Array.isArray(draft.attachments) ? draft.attachments : [];
        for (const name of removeAttachments ?? []) {
          if (!remaining.some((a) => a.name === name)) {
            const names = remaining.map((a) => a.name).join(', ') || 'none';
            return { isError: true, content: [{ type: 'text' as const, text: `No attachment named ${name} in this draft: it has ${names}.` }] };
          }
          remaining = remaining.filter((a) => a.name !== name);
        }
        const keptAttachments = remaining.map((a) => ({ blobId: a.blobId, type: a.type, name: a.name, disposition: a.disposition ?? 'attachment' }));
        if (keptAttachments.length) replacement.attachments = keptAttachments;

        const refused = await approverFor(server).gate('update_draft', async () => ({
          action: 'update_draft',
          details: [
            ['draft', await approverFor(server).emails(jmapClient, [draftId])],
            ['changes', changed.join(', ')],
            ...approverFor(server).message(
              { ...replacement, attachments: [...remaining.map((a) => ({ name: a.name, size: a.size })), ...promptFiles(files)] },
              { signature, quoted: await quoteAgain(jmapClient, draft, approverFor(server).opts), quotedInText: true }
            ),
          ],
        }));
        if (refused) return refused;
        if (files.length) replacement.attachments = [...keptAttachments, ...(await uploadFiles(jmapClient, files))];

        const [result] = await jmapClient.requestSettled((b) => [
          b.call('Email/set', {
            accountId,
            create: { draft: asEmailCreate(replacement) },
            destroy: [draftId],
            ifInState: ifInState || undefined,
          }),
        ]);
        if (!result.ok) {
          logger.error({ error: result.error, draftId }, 'JMAP error in update_draft');
          if (result.error.type === 'stateMismatch') {
            return {
              isError: true,
              content: [{ type: 'text' as const, text: 'Draft was modified by another client. Please refresh and try again.' }],
            };
          }
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: `Failed to update draft: ${errorText(result.error)}`,
              },
            ],
          };
        }

        // Level 2: notCreated / notDestroyed checks
        const setResponse = result.value;
        const notCreated = setResponse.notCreated?.draft;
        if (notCreated) {
          logger.error({ error: notCreated, draftId }, 'Email/set notCreated in update_draft');
          return {
            isError: true,
            content: [{ type: 'text' as const, text: `Failed to update draft: ${notCreated.type} - ${notCreated.description || ''}` }],
          };
        }
        const newId = setResponse.created?.draft?.id;
        const kept = setResponse.notDestroyed?.[draftId];
        logger.debug({ draftId, newId, updatedFields: changed }, 'update_draft success');
        return {
          content: [
            {
              type: 'text' as const,
              text: JSON.stringify({
                success: true,
                draftId: newId,
                previousDraftId: draftId,
                updated: changed,
                note: kept
                  ? `New draft created, but the previous one could not be deleted (${kept.type}): delete it from Drafts.`
                  : 'Drafts cannot be edited in place: the draft was replaced, use the new draftId.',
              }),
            },
          ],
        };
      } catch (error) {
        // Level 3: try/catch wrapper
        logger.error({ error, draftId }, 'Exception in update_draft');
        return {
          isError: true,
          content: [
            {
              type: 'text' as const,
              text: `Error updating draft: ${errorText(error)}`,
            },
          ],
        };
      }
    }
  );

  // send_draft - send a previously saved draft email (DRAFT-02)
  server.registerTool(
    'send_draft',
    {
      title: 'Send Draft Email',
      description: 'Send a previously saved draft email. Draft will be moved to Sent folder and $draft keyword removed.',
      inputSchema: {
        draftId: z.string().describe('The unique identifier of the draft email to send'),
      },
      annotations: EMAIL_SEND_ANNOTATIONS,
    },
    async ({ draftId }) => {
      logger.debug({ draftId }, 'send_draft called');
      const refused = await approverFor(server).gate('send_draft', async () => {
        const identities = signatureContent ? [] : await identitiesOrNone(jmapClient, logger);
        const signature = (sender?: string) => signatureContent ?? signatureOf(identities, sender);
        return { action: 'send_draft', details: await approverFor(server).stored(jmapClient, draftId, signature) };
      });
      if (refused) return refused;

      try {
        const accountId = jmapClient.getPrimaryAccountId();

        // Step 1: Get identity and mailboxes in a single batch
        const [identityResult, mailboxResult] = await jmapClient.requestSettled((b) => [
          b.call('Identity/get', { accountId }),
          b.call('Mailbox/get', { accountId, properties: ['id', 'role'] }),
        ], inOrder(jmapClient));

        if (!identityResult.ok) {
          logger.error({ error: identityResult.error }, 'Failed to get identity');
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: 'Failed to get sending identity. Contact your administrator.',
              },
            ],
          };
        }

        const identities = await defaultFirst(jmapClient, identityResult.value.list);
        if (identities.length === 0) {
          logger.error({}, 'No sending identity available');
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: 'No sending identity available. Contact your administrator.',
              },
            ],
          };
        }
        const identity = identities[0];

        // Find Sent/Drafts by role
        if (!mailboxResult.ok) {
          logger.error({ error: mailboxResult.error }, 'Failed to get mailboxes');
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: 'Failed to get mailboxes. Cannot send draft.',
              },
            ],
          };
        }

        const mailboxes = mailboxResult.value.list;
        const sentMailbox = mailboxes.find((mb) => mb.role === 'sent');
        const draftsMailbox = mailboxes.find((mb) => mb.role === 'drafts');

        // Step 2: Build onSuccessUpdateEmail for atomic draft-to-sent transition
        const onSuccessUpdate: PatchObject<Email> = {
          'keywords/$draft': null,
        };

        if (sentMailbox && draftsMailbox) {
          onSuccessUpdate[`mailboxIds/${draftsMailbox.id}`] = null;
          onSuccessUpdate[`mailboxIds/${sentMailbox.id}`] = true;
        }

        // Step 3: Submit the draft via EmailSubmission/set
        const [submissionResult] = await jmapClient.requestSettled((b) => [
          b.call('EmailSubmission/set', {
            accountId,
            create: {
              submission: {
                identityId: identity.id,
                emailId: draftId,
              },
            },
            onSuccessUpdateEmail: { '#submission': onSuccessUpdate },
          }),
        ]);

        // Step 4: Check EmailSubmission/set response
        if (!submissionResult.ok) {
          logger.error({ error: submissionResult.error, draftId }, 'JMAP error in send_draft');
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: `Failed to send draft: ${errorText(submissionResult.error)}`,
              },
            ],
          };
        }

        const submissionSetResponse = submissionResult.value;
        if (submissionSetResponse.notCreated?.submission) {
          const error = submissionSetResponse.notCreated.submission;
          logger.error({ error, draftId }, 'EmailSubmission/set notCreated in send_draft');

          // User-friendly error messages
          if (error.type === 'forbiddenFrom') {
            return {
              isError: true,
              content: [
                {
                  type: 'text' as const,
                  text: 'Not authorized to send from this address.',
                },
              ],
            };
          } else if (error.type === 'forbiddenToSend') {
            return {
              isError: true,
              content: [
                {
                  type: 'text' as const,
                  text: 'No permission to send emails.',
                },
              ],
            };
          } else if (error.type === 'tooManyRecipients') {
            return {
              isError: true,
              content: [
                {
                  type: 'text' as const,
                  text: 'Too many recipients.',
                },
              ],
            };
          } else if (error.type === 'invalidEmail') {
            return {
              isError: true,
              content: [
                {
                  type: 'text' as const,
                  text: 'Draft is invalid or missing required fields.',
                },
              ],
            };
          }

          // Generic fallback
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: `Failed to send draft: ${error.type}`,
              },
            ],
          };
        }

        const createdSubmission = submissionSetResponse.created?.submission;
        if (!createdSubmission) {
          logger.error({}, 'No created submission in response');
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: 'Failed to send draft: no submission created in response',
              },
            ],
          };
        }

        logger.debug({ draftId, submissionId: createdSubmission.id, movedToSent: !!sentMailbox }, 'send_draft success');
        return {
          content: [
            {
              type: 'text' as const,
              text: JSON.stringify({
                success: true,
                draftId,
                submissionId: createdSubmission.id,
                movedToSent: !!sentMailbox,
              }),
            },
          ],
        };
      } catch (error) {
        logger.error({ error, draftId }, 'Exception in send_draft');
        return {
          isError: true,
          content: [
            {
              type: 'text' as const,
              text: `Error sending draft: ${errorText(error)}`,
            },
          ],
        };
      }
    }
  );

  logger.debug('Email operation tools registered: mark_as_read, mark_as_unread, delete_email, move_email, add_label, remove_label, create_draft, update_draft, send_draft');
}
