/**
 * Batch email operation MCP tools for managing multiple emails via JMAP.
 * Tools: batch_mark_read, batch_mark_unread, batch_move, batch_delete, batch_add_label, batch_remove_label.
 * These tools enable AI assistants to perform bulk email operations efficiently.
 */
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import type { Email, PatchObject, SetError } from '@linagora/jmap-client-ts';
import { errorText, type JmapClient } from '../../jmap/client.js';
import type { Logger } from '../../config/logger.js';
import { approverFor } from '../approval.js';
import { labelChange, labelInputs } from './labels.js';

/**
 * Result format for batch operations with per-email success/failure reporting.
 */
interface BatchOperationResult {
  success: boolean; // true if ALL succeeded
  total: number;
  succeeded: number;
  failed: number;
  results: {
    succeeded: string[];
    failed: Array<{ emailId: string; error: string }>;
  };
}

/**
 * Common annotations for non-destructive batch write operations.
 */
const BATCH_WRITE_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
};

/**
 * Annotations for destructive batch operations (delete).
 */
const BATCH_DESTRUCTIVE_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false, // NOT idempotent - permanent delete cannot be undone
  openWorldHint: true,
};

/**
 * Build a BatchOperationResult from JMAP Email/set response.
 * @param emailIds Original array of email IDs in the request
 * @param updated Record of successfully updated email IDs
 * @param notUpdated Record of failed email IDs with error details
 */
function buildBatchResult(
  emailIds: string[],
  updated: Record<string, unknown> | null | undefined,
  notUpdated: Record<string, SetError> | null | undefined
): BatchOperationResult {
  const succeededIds = Object.keys(updated || {});
  const failedEntries: Array<{ emailId: string; error: string }> = [];

  for (const [emailId, error] of Object.entries(notUpdated || {})) {
    failedEntries.push({
      emailId,
      error: `${error.type}${error.description ? `: ${error.description}` : ''}`,
    });
  }

  return {
    success: failedEntries.length === 0,
    total: emailIds.length,
    succeeded: succeededIds.length,
    failed: failedEntries.length,
    results: {
      succeeded: succeededIds,
      failed: failedEntries,
    },
  };
}

/**
 * Build a BatchOperationResult from JMAP Email/set destroy response.
 * @param emailIds Original array of email IDs in the request
 * @param destroyed Array of successfully destroyed email IDs
 * @param notDestroyed Record of failed email IDs with error details
 */
function buildBatchDestroyResult(
  emailIds: string[],
  destroyed: string[] | null | undefined,
  notDestroyed: Record<string, SetError> | null | undefined
): BatchOperationResult {
  const succeededIds = destroyed || [];
  const failedEntries: Array<{ emailId: string; error: string }> = [];

  for (const [emailId, error] of Object.entries(notDestroyed || {})) {
    failedEntries.push({
      emailId,
      error: `${error.type}${error.description ? `: ${error.description}` : ''}`,
    });
  }

  return {
    success: failedEntries.length === 0,
    total: emailIds.length,
    succeeded: succeededIds.length,
    failed: failedEntries.length,
    results: {
      succeeded: succeededIds,
      failed: failedEntries,
    },
  };
}

/**
 * Register batch email operation MCP tools with the server.
 * @param server MCP server instance
 * @param jmapClient JMAP client for API calls
 * @param logger Pino logger
 */
export function registerBatchOperationTools(
  server: McpServer,
  jmapClient: JmapClient,
  logger: Logger
): void {
  // batch_mark_read - set $seen keyword on multiple emails
  server.registerTool(
    'batch_mark_read',
    {
      title: 'Batch Mark Emails as Read',
      description: 'Mark multiple emails as read in a single operation.',
      inputSchema: {
        emailIds: z
          .array(z.string())
          .min(1, 'At least one email ID required')
          .max(50, 'Maximum 50 emails per batch operation')
          .describe('Array of email IDs to mark as read (max 50)'),
      },
      annotations: BATCH_WRITE_ANNOTATIONS,
    },
    async ({ emailIds }) => {
      logger.debug({ emailIds, count: emailIds.length }, 'batch_mark_read called');
      const refused = await approverFor(server).gate('batch_mark_read', async () => ({ action: 'batch_mark_read', details: [['emails', await approverFor(server).emails(jmapClient, emailIds)]] }));
      if (refused) return refused;

      try {
        const accountId = jmapClient.getPrimaryAccountId();

        // Build update map for all emails
        const updateMap: Record<string, PatchObject<Email>> = {};
        for (const emailId of emailIds) {
          updateMap[emailId] = { 'keywords/$seen': true };
        }

        const [result] = await jmapClient.requestSettled((b) => [
          b.call('Email/set', {
            accountId,
            update: updateMap,
          }),
        ]);
        if (!result.ok) {
          logger.error({ error: result.error, emailIds }, 'JMAP error in batch_mark_read');
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: `Failed to batch mark emails as read: ${errorText(result.error)}`,
              },
            ],
          };
        }

        const setResponse = result.value;
        const batchResult = buildBatchResult(emailIds, setResponse.updated, setResponse.notUpdated);

        logger.debug(
          { succeeded: batchResult.succeeded, failed: batchResult.failed },
          'batch_mark_read complete'
        );

        return {
          content: [
            {
              type: 'text' as const,
              text: JSON.stringify(batchResult),
            },
          ],
        };
      } catch (error) {
        logger.error({ error, emailIds }, 'Exception in batch_mark_read');
        return {
          isError: true,
          content: [
            {
              type: 'text' as const,
              text: `Error batch marking emails as read: ${errorText(error)}`,
            },
          ],
        };
      }
    }
  );

  // batch_mark_unread - remove $seen keyword from multiple emails
  server.registerTool(
    'batch_mark_unread',
    {
      title: 'Batch Mark Emails as Unread',
      description: 'Mark multiple emails as unread in a single operation.',
      inputSchema: {
        emailIds: z
          .array(z.string())
          .min(1, 'At least one email ID required')
          .max(50, 'Maximum 50 emails per batch operation')
          .describe('Array of email IDs to mark as unread (max 50)'),
      },
      annotations: BATCH_WRITE_ANNOTATIONS,
    },
    async ({ emailIds }) => {
      logger.debug({ emailIds, count: emailIds.length }, 'batch_mark_unread called');
      const refused = await approverFor(server).gate('batch_mark_unread', async () => ({ action: 'batch_mark_unread', details: [['emails', await approverFor(server).emails(jmapClient, emailIds)]] }));
      if (refused) return refused;

      try {
        const accountId = jmapClient.getPrimaryAccountId();

        // Build update map for all emails
        const updateMap: Record<string, PatchObject<Email>> = {};
        for (const emailId of emailIds) {
          updateMap[emailId] = { 'keywords/$seen': null };
        }

        const [result] = await jmapClient.requestSettled((b) => [
          b.call('Email/set', {
            accountId,
            update: updateMap,
          }),
        ]);
        if (!result.ok) {
          logger.error({ error: result.error, emailIds }, 'JMAP error in batch_mark_unread');
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: `Failed to batch mark emails as unread: ${errorText(result.error)}`,
              },
            ],
          };
        }

        const setResponse = result.value;
        const batchResult = buildBatchResult(emailIds, setResponse.updated, setResponse.notUpdated);

        logger.debug(
          { succeeded: batchResult.succeeded, failed: batchResult.failed },
          'batch_mark_unread complete'
        );

        return {
          content: [
            {
              type: 'text' as const,
              text: JSON.stringify(batchResult),
            },
          ],
        };
      } catch (error) {
        logger.error({ error, emailIds }, 'Exception in batch_mark_unread');
        return {
          isError: true,
          content: [
            {
              type: 'text' as const,
              text: `Error batch marking emails as unread: ${errorText(error)}`,
            },
          ],
        };
      }
    }
  );

  // batch_move - move multiple emails to a different mailbox
  server.registerTool(
    'batch_move',
    {
      title: 'Batch Move Emails',
      description:
        'Move multiple emails to a different mailbox in a single operation. This replaces all current mailbox associations for each email.',
      inputSchema: {
        emailIds: z
          .array(z.string())
          .min(1, 'At least one email ID required')
          .max(50, 'Maximum 50 emails per batch operation')
          .describe('Array of email IDs to move (max 50)'),
        targetMailboxId: z.string().describe('The ID of the mailbox to move the emails to'),
      },
      annotations: BATCH_WRITE_ANNOTATIONS,
    },
    async ({ emailIds, targetMailboxId }) => {
      logger.debug(
        { emailIds, count: emailIds.length, targetMailboxId },
        'batch_move called'
      );
      const refused = await approverFor(server).gate('batch_move', async () => ({ action: 'batch_move', details: [['emails', await approverFor(server).emails(jmapClient, emailIds)], ['destination', await approverFor(server).mailbox(jmapClient, targetMailboxId)]] }));
      if (refused) return refused;

      try {
        const accountId = jmapClient.getPrimaryAccountId();

        // Build update map for all emails
        const updateMap: Record<string, PatchObject<Email>> = {};
        for (const emailId of emailIds) {
          updateMap[emailId] = { mailboxIds: { [targetMailboxId]: true } };
        }

        const [result] = await jmapClient.requestSettled((b) => [
          b.call('Email/set', {
            accountId,
            update: updateMap,
          }),
        ]);
        if (!result.ok) {
          logger.error({ error: result.error, emailIds }, 'JMAP error in batch_move');
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: `Failed to batch move emails: ${errorText(result.error)}`,
              },
            ],
          };
        }

        const setResponse = result.value;
        const batchResult = buildBatchResult(emailIds, setResponse.updated, setResponse.notUpdated);

        logger.debug(
          { succeeded: batchResult.succeeded, failed: batchResult.failed, targetMailboxId },
          'batch_move complete'
        );

        return {
          content: [
            {
              type: 'text' as const,
              text: JSON.stringify({ ...batchResult, targetMailboxId }),
            },
          ],
        };
      } catch (error) {
        logger.error({ error, emailIds }, 'Exception in batch_move');
        return {
          isError: true,
          content: [
            {
              type: 'text' as const,
              text: `Error batch moving emails: ${errorText(error)}`,
            },
          ],
        };
      }
    }
  );

  // batch_delete - permanently destroy or move to Trash multiple emails
  server.registerTool(
    'batch_delete',
    {
      title: 'Batch Delete Emails',
      description:
        'Delete multiple emails in a single operation. By default moves to Trash. Use permanent=true to permanently destroy.',
      inputSchema: {
        emailIds: z
          .array(z.string())
          .min(1, 'At least one email ID required')
          .max(50, 'Maximum 50 emails per batch operation')
          .describe('Array of email IDs to delete (max 50)'),
        permanent: z
          .boolean()
          .default(false)
          .describe('If true, permanently destroy the emails. Default: false (move to Trash)'),
      },
      annotations: BATCH_DESTRUCTIVE_ANNOTATIONS,
    },
    async ({ emailIds, permanent }) => {
      logger.debug(
        { emailIds, count: emailIds.length, permanent },
        'batch_delete called'
      );
      const refused = await approverFor(server).gate('batch_delete', async () => ({ action: permanent ? 'batch_delete_permanently' : 'batch_delete', details: [['emails', await approverFor(server).emails(jmapClient, emailIds)]] }));
      if (refused) return refused;

      try {
        const accountId = jmapClient.getPrimaryAccountId();

        if (permanent) {
          // Permanent delete using destroy
          const [result] = await jmapClient.requestSettled((b) => [
            b.call('Email/set', {
              accountId,
              destroy: emailIds,
            }),
          ]);
          if (!result.ok) {
            logger.error({ error: result.error, emailIds }, 'JMAP error in batch_delete (permanent)');
            return {
              isError: true,
              content: [
                {
                  type: 'text' as const,
                  text: `Failed to batch delete emails: ${errorText(result.error)}`,
                },
              ],
            };
          }

          const setResponse = result.value;
          const batchResult = buildBatchDestroyResult(
            emailIds,
            setResponse.destroyed,
            setResponse.notDestroyed
          );

          logger.debug(
            { succeeded: batchResult.succeeded, failed: batchResult.failed },
            'batch_delete (permanent) complete'
          );

          return {
            content: [
              {
                type: 'text' as const,
                text: JSON.stringify({ ...batchResult, action: 'permanently_deleted' }),
              },
            ],
          };
        } else {
          // Move to Trash - query Trash mailbox ONCE
          const [queryResult] = await jmapClient.requestSettled((b) => [
            b.call('Mailbox/query', {
              accountId,
              filter: { role: 'trash' },
            }),
          ]);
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
            // No Trash mailbox found - fall back to permanent delete
            logger.warn({ emailIds }, 'No Trash mailbox found, performing permanent delete');

            const [destroyResult] = await jmapClient.requestSettled((b) => [
              b.call('Email/set', {
                accountId,
                destroy: emailIds,
              }),
            ]);
            if (!destroyResult.ok) {
              logger.error(
                { error: destroyResult.error, emailIds },
                'JMAP error in batch_delete (fallback)'
              );
              return {
                isError: true,
                content: [
                  {
                    type: 'text' as const,
                    text: `Failed to batch delete emails: ${errorText(destroyResult.error)}`,
                  },
                ],
              };
            }

            const destroySetResponse = destroyResult.value;
            const batchResult = buildBatchDestroyResult(
              emailIds,
              destroySetResponse.destroyed,
              destroySetResponse.notDestroyed
            );

            return {
              content: [
                {
                  type: 'text' as const,
                  text: JSON.stringify({ ...batchResult, action: 'permanently_deleted' }),
                },
              ],
            };
          }

          const trashMailboxId = trashIds[0];

          // Build update map to move all emails to Trash
          const updateMap: Record<string, PatchObject<Email>> = {};
          for (const emailId of emailIds) {
            updateMap[emailId] = { mailboxIds: { [trashMailboxId]: true } };
          }

          const [moveResult] = await jmapClient.requestSettled((b) => [
            b.call('Email/set', {
              accountId,
              update: updateMap,
            }),
          ]);
          if (!moveResult.ok) {
            logger.error({ error: moveResult.error, emailIds }, 'JMAP error in batch_delete (move)');
            return {
              isError: true,
              content: [
                {
                  type: 'text' as const,
                  text: `Failed to batch move emails to Trash: ${errorText(moveResult.error)}`,
                },
              ],
            };
          }

          const setResponse = moveResult.value;
          const batchResult = buildBatchResult(emailIds, setResponse.updated, setResponse.notUpdated);

          logger.debug(
            { succeeded: batchResult.succeeded, failed: batchResult.failed, trashMailboxId },
            'batch_delete (move to Trash) complete'
          );

          return {
            content: [
              {
                type: 'text' as const,
                text: JSON.stringify({ ...batchResult, action: 'moved_to_trash' }),
              },
            ],
          };
        }
      } catch (error) {
        logger.error({ error, emailIds }, 'Exception in batch_delete');
        return {
          isError: true,
          content: [
            {
              type: 'text' as const,
              text: `Error batch deleting emails: ${errorText(error)}`,
            },
          ],
        };
      }
    }
  );

  // batch_add_label - add a label, or a mailbox, to multiple emails without removing existing ones
  server.registerTool(
    'batch_add_label',
    {
      title: 'Batch Add Label to Emails',
      description:
        'Add a label to multiple emails, by its name: they stay in their folders, with their other labels.',
      inputSchema: {
        emailIds: z
          .array(z.string())
          .min(1, 'At least one email ID required')
          .max(50, 'Maximum 50 emails per batch operation')
          .describe('Array of email IDs to add the label to (max 50)'),
        ...labelInputs('the ID of a folder to add the emails to'),
      },
      annotations: BATCH_WRITE_ANNOTATIONS,
    },
    async ({ emailIds, label, mailboxId }) => {
      logger.debug(
        { emailIds, count: emailIds.length, label, mailboxId },
        'batch_add_label called'
      );
      const change = await labelChange(server, jmapClient, { label, mailboxId }, true);
      if ('isError' in change) return change;
      const refused = await approverFor(server).gate('batch_add_label', async () => ({ action: 'batch_add_label', details: [['emails', await approverFor(server).emails(jmapClient, emailIds)], ['label', await change.shown()]] }));
      if (refused) return refused;

      try {
        const accountId = jmapClient.getPrimaryAccountId();

        // Build update map using path syntax to add label without removing others
        const updateMap: Record<string, PatchObject<Email>> = {};
        for (const emailId of emailIds) {
          updateMap[emailId] = change.patch;
        }

        const [result] = await jmapClient.requestSettled((b) => [
          b.call('Email/set', {
            accountId,
            update: updateMap,
          }),
        ]);
        if (!result.ok) {
          logger.error({ error: result.error, emailIds }, 'JMAP error in batch_add_label');
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: `Failed to batch add label: ${errorText(result.error)}`,
              },
            ],
          };
        }

        const setResponse = result.value;
        const batchResult = buildBatchResult(emailIds, setResponse.updated, setResponse.notUpdated);

        logger.debug(
          { succeeded: batchResult.succeeded, failed: batchResult.failed, label, mailboxId },
          'batch_add_label complete'
        );

        return {
          content: [
            {
              type: 'text' as const,
              text: JSON.stringify({ ...batchResult, label: change.label, mailboxId }),
            },
          ],
        };
      } catch (error) {
        logger.error({ error, emailIds }, 'Exception in batch_add_label');
        return {
          isError: true,
          content: [
            {
              type: 'text' as const,
              text: `Error batch adding label: ${errorText(error)}`,
            },
          ],
        };
      }
    }
  );

  // batch_remove_label - remove a label, or a mailbox, from multiple emails
  server.registerTool(
    'batch_remove_label',
    {
      title: 'Batch Remove Label from Emails',
      description:
        'Remove a label from multiple emails, by its name: they stay in their folders, with their other labels.',
      inputSchema: {
        emailIds: z
          .array(z.string())
          .min(1, 'At least one email ID required')
          .max(50, 'Maximum 50 emails per batch operation')
          .describe('Array of email IDs to remove the label from (max 50)'),
        ...labelInputs('the ID of a folder to take the emails out of; each must stay in one at least'),
      },
      annotations: BATCH_WRITE_ANNOTATIONS,
    },
    async ({ emailIds, label, mailboxId }) => {
      logger.debug(
        { emailIds, count: emailIds.length, label, mailboxId },
        'batch_remove_label called'
      );
      const change = await labelChange(server, jmapClient, { label, mailboxId }, false);
      if ('isError' in change) return change;
      const refused = await approverFor(server).gate('batch_remove_label', async () => ({ action: 'batch_remove_label', details: [['emails', await approverFor(server).emails(jmapClient, emailIds)], ['label', await change.shown()]] }));
      if (refused) return refused;

      try {
        const accountId = jmapClient.getPrimaryAccountId();

        // Build update map using path syntax to remove label
        const updateMap: Record<string, PatchObject<Email>> = {};
        for (const emailId of emailIds) {
          updateMap[emailId] = change.patch;
        }

        const [result] = await jmapClient.requestSettled((b) => [
          b.call('Email/set', {
            accountId,
            update: updateMap,
          }),
        ]);
        if (!result.ok) {
          logger.error({ error: result.error, emailIds }, 'JMAP error in batch_remove_label');
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: `Failed to batch remove label: ${errorText(result.error)}`,
              },
            ],
          };
        }

        const setResponse = result.value;
        const batchResult = buildBatchResult(emailIds, setResponse.updated, setResponse.notUpdated);

        logger.debug(
          { succeeded: batchResult.succeeded, failed: batchResult.failed, label, mailboxId },
          'batch_remove_label complete'
        );

        return {
          content: [
            {
              type: 'text' as const,
              text: JSON.stringify({ ...batchResult, label: change.label, mailboxId }),
            },
          ],
        };
      } catch (error) {
        logger.error({ error, emailIds }, 'Exception in batch_remove_label');
        return {
          isError: true,
          content: [
            {
              type: 'text' as const,
              text: `Error batch removing label: ${errorText(error)}`,
            },
          ],
        };
      }
    }
  );

  logger.debug(
    'Batch operation tools registered: batch_mark_read, batch_mark_unread, batch_move, batch_delete, batch_add_label, batch_remove_label'
  );
}
