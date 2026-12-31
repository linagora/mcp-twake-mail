/**
 * The labels of Twake Mail. An e-mail has a label when it has the label's keyword: putting one on
 * leaves its folder and its other labels alone.
 * https://github.com/linagora/tmail-backend/blob/master/docs/modules/ROOT/pages/tmail-backend/jmap-extensions/jmapLabels.adoc
 */
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Email, PatchObject } from '@linagora/jmap-client-ts';
import { LINAGORA_CAPABILITIES } from '@linagora/jmap-client-ts/linagora';
import type { Logger } from '../../config/logger.js';
import { errorText, type JmapClient } from '../../jmap/client.js';
import { approverFor } from '../approval.js';

/** What the label tools take: a label by its name, or, as before 7.2.0, a folder by its ID. */
export const labelInputs = (folder: string) => ({
  label: z.string().optional().describe('Name of the label, as Twake Mail shows it'),
  mailboxId: z.string().optional().describe(`Instead of label: ${folder}`),
});

/** What putting a label on an e-mail, or taking it off, changes in the e-mail. */
interface LabelChange {
  patch: PatchObject<Email>;
  /** The name of the label, as the server has it; none for a folder */
  label?: string;
  /** What the approval shows */
  shown: () => Promise<string>;
}

type Refusal = { isError: true; content: { type: 'text'; text: string }[] };
const refuse = (why: string): Refusal => ({ isError: true, content: [{ type: 'text', text: `Nothing was done: ${why}` }] });

const allLabels = async (jmap: JmapClient) => (await jmap.call('Label/get', { accountId: jmap.getPrimaryAccountId(), ids: null })).list;

/** A name whatever its case and the way its accents are written. */
const comparable = (name: string) => name.trim().normalize('NFC').toLowerCase();

/**
 * Finds the label, or the folder, a tool was given.
 * @param given What the agent gave: a label or a folder
 * @param on true to put it on, false to take it off
 * @returns What to change in each e-mail, or the answer of the tool when there is nothing to change
 */
export async function labelChange(
  server: McpServer,
  jmap: JmapClient,
  given: { label?: string; mailboxId?: string },
  on: boolean
): Promise<LabelChange | Refusal> {
  const { mailboxId } = given;
  const name = given.label?.trim();
  const value = on ? true : null;
  if (!name === !mailboxId) return refuse('give either label, the name of a label, or mailboxId, the ID of a folder.');
  if (mailboxId) return { patch: { [`mailboxIds/${mailboxId}`]: value }, shown: () => approverFor(server).mailbox(jmap, mailboxId) };
  if (!jmap.hasCapability(LINAGORA_CAPABILITIES.labels)) return refuse('this mail server has no labels.');

  let labels;
  try {
    labels = await allLabels(jmap);
  } catch (error) {
    return refuse(`the labels could not be read: ${errorText(error)}`);
  }
  const label = labels.find((l) => l.displayName === name) ?? labels.find((l) => comparable(l.displayName) === comparable(name!));
  if (!label) {
    const names = labels.map((l) => `"${l.displayName}"`).join(', ');
    return refuse(`no label is named "${name}". ${names ? `The labels are: ${names}.` : 'There is no label yet.'} Only the user makes one, in Twake Mail.`);
  }
  // a JSON pointer: RFC 8620 §5.3, RFC 6901 §3
  const keyword = label.keyword.replace(/~/g, '~0').replace(/\//g, '~1');
  return { patch: { [`keywords/${keyword}`]: value }, label: label.displayName, shown: async () => label.displayName };
}

/** The keywords that are no labels: the flags an e-mail is given with. */
const FLAGS = new Set(['$seen', '$flagged', '$draft', '$answered', '$forwarded']);

/**
 * The names of the labels that e-mails have, by keyword. The server is asked only when an e-mail
 * may have one, and an e-mail is given without them when they cannot be read.
 */
export async function labelNames(
  jmap: JmapClient,
  logger: Logger,
  emails: { keywords?: Record<string, boolean> }[]
): Promise<ReadonlyMap<string, string>> {
  const mayHaveSome = emails.some(({ keywords }) => Object.keys(keywords ?? {}).some((keyword) => !FLAGS.has(keyword)));
  if (!mayHaveSome || !jmap.hasCapability(LINAGORA_CAPABILITIES.labels)) return new Map();
  try {
    return new Map((await allLabels(jmap)).map((l) => [l.keyword, l.displayName]));
  } catch (error) {
    logger.warn({ error: errorText(error) }, 'The names of the labels could not be read');
    return new Map();
  }
}
