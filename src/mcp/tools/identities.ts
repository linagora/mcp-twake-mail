/**
 * The identities of the account, as the user sets them in Twake Mail: who sends.
 */
import type { Identity } from '@linagora/jmap-client-ts';
import { LINAGORA_CAPABILITIES } from '@linagora/jmap-client-ts/linagora';
import type { Logger } from '../../config/logger.js';
import type { JmapClient } from '../../jmap/client.js';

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
    logger.debug('Could not fetch the identities: the draft has no from field');
    return [];
  }
}
