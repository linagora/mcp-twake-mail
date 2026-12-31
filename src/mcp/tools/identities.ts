/**
 * The identities of the account, as the user sets them in Twake Mail: who sends, and with which signature.
 */
import type { Identity } from '@linagora/jmap-client-ts';
import { LINAGORA_CAPABILITIES } from '@linagora/jmap-client-ts/linagora';
import type { Logger } from '../../config/logger.js';
import type { JmapClient } from '../../jmap/client.js';
import type { SignatureContent } from '../../signature/index.js';
import { htmlToText, textToHtml } from './draft-body.js';
import { bodyInner } from './html-page.js';

const ORDER = LINAGORA_CAPABILITIES.jamesIdentitySortOrder;
const LAST = Number.MAX_SAFE_INTEGER;

/** Options of a request that reads the identities: James gives their order only when asked. */
export const inOrder = (jmap: JmapClient): { extraCapabilities?: string[] } => (jmap.hasCapability(ORDER) ? { extraCapabilities: [ORDER] } : {});

const sameAddress = (a?: string, b?: string): boolean => a?.toLowerCase() === b?.toLowerCase();

/**
 * The identities as Twake Mail sorts them, the default one first: the server gives them in no order. After the order
 * the user chose come the ones the server made (they cannot be deleted), then the account's own address, then the names.
 */
export async function defaultFirst(jmap: JmapClient, identities: readonly Identity[] | undefined): Promise<Identity[]> {
  const { username } = await jmap.getSession();
  return [...(identities ?? [])].sort(
    (a, b) =>
      (a.sortOrder ?? LAST) - (b.sortOrder ?? LAST) ||
      Number(a.mayDelete) - Number(b.mayDelete) ||
      Number(sameAddress(b.email, username)) - Number(sameAddress(a.email, username)) ||
      (a.name ?? '').localeCompare(b.name ?? '')
  );
}

/** The same, or none where the server gives none, as to an account that may not send: a draft is written all the same. */
export async function identitiesOrNone(jmap: JmapClient, logger: Logger): Promise<Identity[]> {
  try {
    return await defaultFirst(jmap, (await jmap.call('Identity/get', { accountId: jmap.getPrimaryAccountId() }, inOrder(jmap))).list);
  } catch {
    logger.debug('Could not fetch the identities: neither their address nor their signature is used');
    return [];
  }
}

/** The start of a signature up to a delimiter of its own ("--"), alone or below a line of closing words ("Cordialement,"). */
const OWN_DELIMITER = /^((?:\s|<[^<>]+>)*)(?:[^<>\s][^<>]*,((?:\s|&nbsp;|<[^<>]+>)*))?-{2,}(?:\s|&nbsp;)*(?:<br\b[^<>]*>\s*|(?=<\/div>))/i;

/** The HTML without that start: the e-mail has its delimiter, and closing words in its text. */
const belowDelimiter = (html: string): string => {
  const below = html.replace(OWN_DELIMITER, (_, before: string, between = '') => `${before}${between}`.replace(/<br\b[^<>]*>\s*/gi, ''));
  return below === html ? html : below.replace(/^(?:\s*<div\b[^<>]*>\s*<\/div>)+\s*/i, '');
};

/** The HTML of a signature as the composer of Twake Mail shows it: a paragraph is a line, an empty one an empty line. */
const asLines = (html: string): string =>
  belowDelimiter(bodyInner(html).replace(/<(\/?)p\b/gi, '<$1div')).replace(/(<div\b[^<>]*>)\s*(?:<br\b[^<>]*>\s*)?(<\/div>)/gi, '$1&nbsp;$2');

/** Its text: a block starts and ends a line, as many as start or end there, and a last <br> in it adds none. */
const asText = (html: string): string =>
  htmlToText(
    html
      .replace(/\s+/g, ' ')
      .replace(/ ?<br\b[^<>]*> ?/gi, '<br>')
      .replace(/(?:<br>)?(?: ?<\/?(?:div|[uo]l|li|h[1-6]|table|t(?:body|[rdh]))\b[^<>]*>)+ ?/gi, '<br>')
  );

/** The signature that an address sends with, as in Twake Mail: its identity's, the first one's when it has several. */
export function signatureOf(identities: readonly Identity[], sender = identities[0]?.email): SignatureContent | undefined {
  const identity = identities.find(({ email }) => sameAddress(email, sender));
  // the HTML signature when there is one, else the text one
  const html = asLines(identity?.htmlSignature?.trim() || textToHtml(identity?.textSignature ?? ''));
  const text = asText(html);
  return text || /<img\b/i.test(html) ? { html, text } : undefined;
}
