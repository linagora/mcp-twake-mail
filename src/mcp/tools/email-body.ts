/**
 * What Email/get asks the server for to send the body of a mail (get_email, get_thread_emails).
 */

/**
 * The text of a mail, and its HTML only when asked: the HTML part of a mail is often several times
 * the size of its text. Without the list of HTML parts, an HTML-only mail, whose HTML part RFC 8621
 * lists in textBody too, comes once, in textBody.
 * @param properties The properties of the mail, htmlBody included
 * @param includeHtml Whether to send the HTML body too
 */
export function bodyRequest<Property extends string>(properties: readonly Property[], includeHtml: boolean) {
  return {
    properties: includeHtml ? properties : properties.filter((property) => property !== 'htmlBody'),
    fetchTextBodyValues: true,
    fetchHTMLBodyValues: includeHtml,
  };
}
