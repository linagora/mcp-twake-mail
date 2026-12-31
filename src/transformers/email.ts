/**
 * Email transformer - converts JMAP Email objects to SimplifiedEmail DTOs.
 * Implements TRANS-03: keyword to boolean flag conversion.
 */
import type { Email, EmailAddress as JMAPEmailAddress, EmailBodyPart } from '@linagora/jmap-client-ts';
import type { SimplifiedEmail, EmailAddress, SimplifiedAttachment, EmailSummary } from '../types/dto.js';

/** A body part reference (textBody or htmlBody): only its partId and type are read. */
type JMAPBodyPart = Pick<EmailBodyPart, 'partId' | 'type'>;

/** An attachment part, as requested with bodyProperties. */
type JMAPAttachment = Pick<EmailBodyPart, 'blobId' | 'type' | 'name' | 'size'>;

/**
 * The JMAP Email properties needed for transformation. mailboxIds and keywords are read as
 * booleans; the other properties are optional, as not every call requests them.
 */
type JMAPEmail = Pick<Email, 'id' | 'blobId' | 'threadId' | 'receivedAt' | 'subject'> & {
  mailboxIds: Record<string, boolean>;
  keywords?: Record<string, boolean>;
  from: JMAPEmailAddress[] | null;
  to: JMAPEmailAddress[] | null;
} & Partial<
    Pick<Email, 'cc' | 'bcc' | 'replyTo' | 'preview' | 'size' | 'hasAttachment' | 'bodyValues' | 'messageId' | 'inReplyTo' | 'references'>
  > & {
    textBody?: JMAPBodyPart[];
    htmlBody?: JMAPBodyPart[];
    attachments?: JMAPAttachment[];
  };

/**
 * Convert JMAP mailboxIds object to string array.
 * Filters to only include mailboxes where value is true.
 * @param mailboxIds Record of mailbox ID to boolean
 * @returns Array of mailbox IDs
 */
function convertMailboxIds(mailboxIds: Record<string, boolean>): string[] {
  return Object.entries(mailboxIds)
    .filter(([, isInMailbox]) => isInMailbox)
    .map(([mailboxId]) => mailboxId);
}

/**
 * Extract boolean flag from keywords object.
 * @param keywords Keywords object or undefined
 * @param keyword Keyword to check (e.g., '$seen')
 * @returns true if keyword is set, false otherwise
 */
function hasKeyword(keywords: Record<string, boolean> | undefined, keyword: string): boolean {
  return keywords?.[keyword] === true;
}

/** The names of the labels of an e-mail, by their keywords; no property when it has none. */
export function labelsOf(keywords: Record<string, boolean> | undefined, labels: ReadonlyMap<string, string>): { labels?: string[] } {
  const names = Object.keys(keywords ?? {}).flatMap((keyword) => labels.get(keyword) ?? []);
  return names.length ? { labels: names } : {};
}

/**
 * Transform JMAP email addresses to EmailAddress DTOs.
 * @param addresses JMAP email addresses
 * @returns EmailAddress array
 */
function transformAddresses(addresses: JMAPEmailAddress[] | null | undefined): EmailAddress[] {
  if (!addresses) {
    return [];
  }
  return addresses.map((addr) => ({
    name: addr.name,
    email: addr.email,
  }));
}

/**
 * Extract body content from JMAP body parts and values.
 * @param bodyParts Body part references (textBody or htmlBody)
 * @param bodyValues Body values keyed by partId
 * @returns Extracted body text or undefined
 */
function extractBodyContent(
  bodyParts: JMAPBodyPart[] | undefined,
  bodyValues: Email['bodyValues'] | undefined
): string | undefined {
  if (!bodyParts || !bodyValues || bodyParts.length === 0) {
    return undefined;
  }
  // Use first body part
  const firstPart = bodyParts[0];
  const value = firstPart.partId === null ? undefined : bodyValues[firstPart.partId];
  return value?.value;
}

/**
 * Transform JMAP attachments to SimplifiedAttachment DTOs.
 * @param attachments JMAP attachments
 * @returns SimplifiedAttachment array or undefined
 */
function transformAttachments(
  attachments: JMAPAttachment[] | undefined
): SimplifiedAttachment[] | undefined {
  if (!attachments || attachments.length === 0) {
    return undefined;
  }
  return attachments.map((att) => ({
    // an attachment is a leaf part: it always has a blob
    blobId: att.blobId as string,
    type: att.type,
    name: att.name,
    size: att.size,
  }));
}

/**
 * Transform a JMAP Email object to SimplifiedEmail DTO.
 * Converts keywords to boolean flags and mailboxIds to array.
 *
 * Keyword mapping:
 * - $seen -> isRead
 * - $flagged -> isFlagged
 * - $draft -> isDraft
 * - $answered -> isAnswered
 * - $forwarded -> isForwarded
 *
 * @param jmapEmail JMAP Email object
 * @param labels The name of each label, by keyword
 * @returns SimplifiedEmail DTO
 */
export function transformEmail(jmapEmail: JMAPEmail, labels: ReadonlyMap<string, string> = new Map()): SimplifiedEmail {
  const keywords = jmapEmail.keywords;

  const result: SimplifiedEmail = {
    // Core identifiers
    id: jmapEmail.id,
    blobId: jmapEmail.blobId,
    threadId: jmapEmail.threadId,

    // Convert mailboxIds from object to array
    mailboxIds: convertMailboxIds(jmapEmail.mailboxIds),

    // Convert keywords to boolean flags
    isRead: hasKeyword(keywords, '$seen'),
    isFlagged: hasKeyword(keywords, '$flagged'),
    isDraft: hasKeyword(keywords, '$draft'),
    isAnswered: hasKeyword(keywords, '$answered'),
    isForwarded: hasKeyword(keywords, '$forwarded'),
    ...labelsOf(keywords, labels),

    // Timestamp
    receivedAt: jmapEmail.receivedAt,

    // Content metadata
    subject: jmapEmail.subject,

    // Address fields
    from: transformAddresses(jmapEmail.from),
    to: transformAddresses(jmapEmail.to),
  };

  // Add optional fields only if present
  if (jmapEmail.preview !== undefined) {
    result.preview = jmapEmail.preview;
  }
  if (jmapEmail.size !== undefined) {
    result.size = jmapEmail.size;
  }
  if (jmapEmail.hasAttachment !== undefined) {
    result.hasAttachment = jmapEmail.hasAttachment;
  }
  if (jmapEmail.cc) {
    result.cc = transformAddresses(jmapEmail.cc);
  }
  if (jmapEmail.bcc) {
    result.bcc = transformAddresses(jmapEmail.bcc);
  }
  if (jmapEmail.replyTo) {
    result.replyTo = transformAddresses(jmapEmail.replyTo);
  }
  if (jmapEmail.messageId?.length) {
    result.messageId = jmapEmail.messageId[0];
  }
  if (jmapEmail.inReplyTo?.length) {
    result.inReplyTo = jmapEmail.inReplyTo;
  }
  if (jmapEmail.references?.length) {
    result.references = jmapEmail.references;
  }

  // Extract body content if available
  const textBody = extractBodyContent(jmapEmail.textBody, jmapEmail.bodyValues);
  if (textBody !== undefined) {
    result.textBody = textBody;
  }

  const htmlBody = extractBodyContent(jmapEmail.htmlBody, jmapEmail.bodyValues);
  if (htmlBody !== undefined) {
    result.htmlBody = htmlBody;
  }

  // Transform attachments
  const attachments = transformAttachments(jmapEmail.attachments);
  if (attachments !== undefined) {
    result.attachments = attachments;
  }

  return result;
}

/** The JMAP Email properties a list of results is made from (search_emails) */
export type JMAPEmailSummary = Pick<
  JMAPEmail,
  'id' | 'threadId' | 'receivedAt' | 'subject' | 'mailboxIds' | 'keywords' | 'from' | 'preview' | 'hasAttachment'
>;

/** The most characters of a preview a list of results sends, the ellipsis included */
const PREVIEW_CHARS = 100;

/** Splits a text into graphemes, the characters a reader sees: an emoji made of several code points is one */
const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/**
 * The characters of a text as a reader counts them.
 * @param text Any text
 * @returns Its graphemes, in order
 */
export function charactersOf(text: string): string[] {
  return Array.from(GRAPHEMES.segment(text), ({ segment }) => segment);
}

/**
 * A cut text without its trailing spaces and the one separator among them: a comma, semicolon,
 * colon, full stop, exclamation or question mark, ellipsis, dash, or opening bracket or quote.
 * @param text The text a cut keeps
 * @returns The text the ellipsis follows
 */
function trimEndSeparator(text: string): string {
  return text.replace(/\s*[,;:.!?…–—«“([{-]?\s*$/u, '');
}

/**
 * A preview of at most PREVIEW_CHARS characters, the ellipsis included. A preview that fits stays
 * whole; a longer one ends with its last whole word, without the separator after it, unless that
 * keeps less than half of it: it is then cut short.
 * @param preview The preview the server gives, up to 256 characters
 * @returns The preview a list of results sends
 */
function shortenPreview(preview: string | undefined): string | undefined {
  if (preview === undefined) return preview;
  const chars = charactersOf(preview);
  if (chars.length <= PREVIEW_CHARS) return preview;
  const maxTextChars = PREVIEW_CHARS - 1;
  // the character just after the text included, so that a word ending with the text stays whole
  const lastSpace = chars.slice(0, maxTextChars + 1).map((char) => /\s/.test(char)).lastIndexOf(true);
  const atWordEnd = trimEndSeparator(chars.slice(0, Math.max(lastSpace, 0)).join(''));
  const text =
    charactersOf(atWordEnd).length >= PREVIEW_CHARS / 2 ? atWordEnd : trimEndSeparator(chars.slice(0, maxTextChars).join(''));
  return `${text}…`;
}

/**
 * Transform a JMAP Email to the summary a list of results sends.
 * @param jmapEmail JMAP Email object, with the properties of a summary
 * @param names The name of each mailbox, by id: a mailbox without one keeps its id
 * @param labels The name of each label, by keyword
 * @returns The e-mail's summary
 */
export function transformEmailSummary(
  jmapEmail: JMAPEmailSummary,
  names: ReadonlyMap<string, string>,
  labels: ReadonlyMap<string, string> = new Map()
): EmailSummary {
  return {
    id: jmapEmail.id,
    threadId: jmapEmail.threadId,
    from: transformAddresses(jmapEmail.from),
    subject: jmapEmail.subject,
    receivedAt: jmapEmail.receivedAt,
    preview: shortenPreview(jmapEmail.preview),
    isRead: hasKeyword(jmapEmail.keywords, '$seen'),
    isFlagged: hasKeyword(jmapEmail.keywords, '$flagged'),
    hasAttachment: jmapEmail.hasAttachment,
    mailboxNames: convertMailboxIds(jmapEmail.mailboxIds).map((mailboxId) => names.get(mailboxId) ?? mailboxId),
    ...labelsOf(jmapEmail.keywords, labels),
  };
}
