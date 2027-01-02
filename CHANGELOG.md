# Changelog

All notable changes to mcp-twake-mail are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [7.5.0] - 2027-01-02

### Added
- In Claude Code, each action of a list given to `approve_batch` has its own yes or no: some can be refused, and the others approved.
- Agents are told to use `approve_batch` from three writes on, in the instructions of the server, in every write tool, and after three writes approved one by one. Claude Code may show its agent the names of the tools only: asked for nine forwards, it made nine requests.

### Changed
- Claude Code shows four lines of an approval request and hides the rest: nobody could read the text of an e-mail before it left. It now gets all of it, each line in a field already at yes. The other clients get the same request as before.
- `approve_batch` says once what every action shares, such as the recipients and the text, and names the original of a reply or a forward in place of repeating it: nine forwards were too long for a list, and now fit on a screen. In Claude Code, it gives the sender of an e-mail by name, without the address, unless the name could pass for another one.
- An action too long to be read in a list no longer makes the whole list fail: it is left out, and asks on its own. A list that is full is cut, and the agent told to ask again for the rest.
- A list with an action that cannot be done is refused before the user is asked, with all the reasons at once, in the words of the tools.
- `approve_batch` answers the agent in English whatever `USER_LANGUAGE` is, as the other tools do.

## [7.4.0] - 2027-01-01

### Added
- `get_attachment_files` gives the files attached to an e-mail, to read them: an assistant had the small ones as base64 in a text, which it can hardly open, and the others only once saved on this computer. They go to the MCP client as embedded resources, whole, after a list of their names, types and sizes; nothing is written to the disk, and there is nothing to approve. `blobIds` asks for some of them; without it, every attachment comes, except the images shown in the text. One answer holds 5 MiB of files at most: a file left out is named with the reason, and the others still come. A file of another e-mail is refused.

## [7.3.1] - 2026-12-31

### Security
- The approval prompt shows the HTML version of an e-mail too, as text, when it does not say what the plain text says. Both versions leave and most mail apps show the HTML one, while the prompt showed the plain text only: an assistant could have one text approved and send another. What may hide, move or add words is told between `‹` and `›`, as is the address of a link that its text does not show. This covers `send_email`, `reply_email`, `forward_email`, `create_draft`, `reply_draft`, `update_draft` and `send_draft`. A draft with an HTML version only is shown as text, no longer as its HTML code.
- A name or a subject stays on its line in a prompt, and a name that could pass for another address, or for several, is between quotes. They may come from the sender of an e-mail, who could add lines to the prompt, such as a second `To:`.
- A prompt tells the characters that do not show or that turn the text around them, as `�`, and the long blanks that would push the rest of a text out of sight.
- The original in a reply or a forward stays in its place. Someone could write an e-mail that, once quoted or forwarded, hid the words of the user from the recipients or put others over them, with its style sheet in a forward and the style of its tags in both, while the prompt only named the original; another one could block the server. It is now read as a browser reads it, then written again with every tag closed, without style sheets, comments, nor the styles that take a text out of its place. A forwarded message may lose the part of its look that came from a style sheet.
- The time to read a text follows its size, no longer the square of it: 100,000 spaces in a row in an HTML original took more than four seconds, and twice as many four times longer, during which the server answered nothing. A text with thousands of `>` at the start of a line made the tool fail; it now shows as it is written.

### Fixed
- The quote of an original that holds a whole page, as some mail apps write their answers, no longer stops at the end of that page.
- `forward_email` keeps the line ends of a message without HTML.

## [7.3.0] - 2026-12-31

### Added
- Without a signature file, drafts and sent e-mails carry the signature set in Twake Mail for the address that sends, where they had none. It is read for each e-mail: a change there goes in the next one. A `--` line of its own at the start, and the closing words above it, are left out, as the e-mail has both. `JMAP_SIGNATURE_PATH` still takes its place.

### Fixed
- E-mails leave from the default identity of Twake Mail. The server gives the identities in no order, and the first one was taken: an account with several addresses, or a team mailbox, could write from another one. `JMAP_DEFAULT_FROM` still chooses the address of the e-mails sent.

## [7.2.0] - 2026-12-31

### Added
- The labels of Twake Mail: `add_label`, `remove_label`, `batch_add_label` and `batch_remove_label` take `label`, the name Twake Mail shows, whatever its case. Only the label changes: the e-mail stays in its folder, read or not. A name that no label has is refused with the ones there are, and no label is made. `mailboxId`, the ID of a folder, still works in its place.
- `get_email`, `search_emails`, `get_thread_emails` and `get_email_labels` give the labels of an e-mail by name, in `labels`, when it has some.

### Changed
- The signature and the quoted original are written in the blocks Twake Mail makes for its own: in a draft opened there, the signature folds, and changes with the sending identity. A signature or a quote that the original held stays plain content of the quote. The signature is no longer grey.
- `create_draft`, `reply_draft` and `reply_email` ask for `signature: false` or `quote: false` only when the user wants none: a model took "do not write the signature, it is added" for a request to leave it out.
- An answer to an e-mail that no longer exists says that it may have been deleted, and to tell the user: a model wrote a new e-mail instead, without a word about it.

### Fixed
- Drafts keep their empty lines when Twake Mail opens them. Paragraphs were set apart by margins, which its editor drops: they came stuck together, and were sent so. The empty lines of a quoted original no longer show as two there.
- `update_draft` keeps the quote of a reply draft that was opened and saved in Twake Mail.
- `get_thread_emails` removes the quote Twake Mail writes with its attribution line, in an HTML body without a text part.

## [7.1.0] - 2026-12-31

### Added
- E-mails leave formatted: `body` is read as Markdown for their HTML version (bold, italics, lists, tables, links, quotes, code), with the styles in the tags, where mail apps keep them. This goes for `send_email`, `reply_email`, `create_draft`, `reply_draft`, `update_draft` and the note of `forward_email`. The text version stays `body` as written. A text that is not Markdown loses nothing: line breaks, `5*3*2`, `\\server\share`, a line of dashes and HTML tags show as typed, an image becomes a link, and only `http`, `https`, `mailto` and `tel` links can be clicked.

### Changed
- `send_email` and `reply_email` send an HTML version with the text when `htmlBody` is not given: they sent the text alone.
- `reply_email` quotes the original below the signature, as `reply_draft` does; `quote: false` leaves it out. The approval prompt names it, as it names the signature.
- An e-mail made from `body` has one font, its signature and the quoted original included: without any, some mail apps took one with serifs. The original keeps the fonts it has.
- One empty line comes before the signature in the HTML version, where there were two or three.
- `send_email` and `reply_email` say that the signature is added, as `create_draft` does, so that a model does not sign too.

## [7.0.0] - 2026-12-18

### Changed
- **Breaking**: `get_thread_emails` sends the latest 20 e-mails of a thread (`limit`, 1 to 100), oldest first, with `total` and `returned`, and `omitted` when older ones are left out: it sent them all. Only these are read from the server; `get_thread` gives the ids of all.
- **Breaking**: `get_thread_emails` sends each body without the text it quotes from earlier e-mails, which the thread holds already: the `>` lines and the "On … wrote:" or "Le … a écrit :" line before them, what follows such a line when the original comes after it without `>`, what follows an Outlook separator, and in an HTML body without a text part its blockquotes and the quote Gmail writes. A marker stands in their place, and the answers between quoted lines stay. `includeQuotes: true` keeps them.
- **Breaking**: `get_thread_emails` cuts each body after 5000 characters (`maxBodyChars`, 200 to 100 000), once the quotes are removed, an emoji counting as one, and says how many it leaves out: `get_email` gives one e-mail whole.
- **Breaking**: `get_thread_emails` no longer sends the preview of each e-mail, which repeats the start of its body: a real thread of 10 e-mails takes 15% less. `get_email` and `search_emails` still give it.

### Fixed
- **Breaking**: `search_emails` with `subject` keeps only the e-mails whose subject holds every word asked, in any order, whatever their case, accents and punctuation, a phrase between quotes staying whole, as RFC 8621 reads a filter: the JMAP server of Twake splits a word such as "P16", and "PR #163", "Issue #16" and an invoice number came among the results. The server's matches are read by chunks of 100 until a page is full, 500 at most per call, and a page that comes back empty says why. `total`, which would count the e-mails dropped, is left out.
- **Breaking**: `search_emails` gives `nextPosition`, where to ask for the next page: with `subject`, more e-mails than `returned` may have been read, and `position + returned` no longer gives the next page.

## [6.0.0] - 2026-12-13

### Changed
- **Breaking**: `search_emails` gives, for each e-mail, only what a list of results needs: its id, thread, sender, subject, date, whether it is read, flagged or has attachments, its mailbox names and its preview. Its recipients, blob id, mailbox ids and the draft, answered and forwarded flags are left to `get_email`.
- **Breaking**: `search_emails` cuts the preview of each e-mail to 100 characters at most, the ellipsis included and an emoji counting as one: it ends with its last whole word, unless that keeps less than half of it. `get_email` gives the whole text. With the change above, a page of results on a real mailbox takes a little over half its size (879 to 474 bytes an e-mail), 23 KB instead of 43 for 50 e-mails.
- `search_emails` asks to narrow the filters (dates, sender, mailbox, words) rather than page through the results, and to page only when every match is needed: it said to ask again whenever more results remained, and a model paged four times for one question.

## [5.0.0] - 2026-12-12

### Changed
- **Breaking**: `get_email` and `get_thread_emails` return the text of each e-mail without its HTML, often several times the size of the text: on a real mailbox, the last 20 e-mails, or their threads, take a quarter to two fifths of the size they took, depending on their HTML. `includeHtml: true` adds `htmlBody`, as before. An e-mail with only an HTML part still has it in `textBody`, once.
- **Breaking**: `list_mailboxes` gives each mailbox its id, name, role, parent, e-mail counts and subscription, but no longer its rights, sort order or thread counts, which `get_mailbox` still gives: a list of hundreds of mailboxes is less than half as long.
- The tools that indented their JSON answer compact JSON: about a quarter less for a list of e-mails or of mailboxes.

### Fixed
- **Breaking**: `search_emails` gives `total` only when the server sends it, which the JMAP server of Twake does not even when asked: it gave the size of the page instead, and a client could not tell that more results remained. `hasMore` now says whether they do (#63).

## [4.5.1] - 2026-12-04

### Added
- The README has a "Using several accounts" section: the server serves the primary account of its JMAP session, so two mailboxes mean two server entries (or two `TWAKE_AI_HOME` with `mcp-twake-ai`), each with its own session, sender address, signature and approval settings (#28).

### Fixed
- `approve_batch` no longer logs an error ("Exception in <tool>") for each action it describes: stopping a tool to describe it is logged at debug level.

## [4.5.0] - 2026-12-04

### Changed
- JMAP calls go through [@linagora/jmap-client-ts](https://github.com/linagora/jmap-client-ts) 2.0.0-alpha.0 instead of the server's own client. The configuration, the tools and their messages are the same. A server answer of 401 now refreshes the OIDC token, or runs `JMAP_TOKEN_COMMAND` again, then retries once. The session is fetched again when the server says it changed (#54).
- A JMAP session without `uploadUrl` or `downloadUrl` is refused at startup as invalid; the server only warned and started without attachments. An empty value still only warns. The error names the fields a JMAP session must give, instead of only asking to check `JMAP_SESSION_URL` (#54, #55).

### Fixed
- Approval prompts name the account the server acts as (the session's user name) when `JMAP_DEFAULT_FROM` is not set; they named none (#54).
- A download or a response whose body arrives slower than `JMAP_REQUEST_TIMEOUT` is reported as a timeout, like a server that does not answer (#54).

## [4.4.0] - 2026-11-20

### Added
- `approve_batch` lets an agent have a series of writes approved at once: one approval for the exact list, then each matching call (with `batchId`) runs without a question, once, within 15 minutes; anything else, or anything changed since, asks as usual. Not to be confused with the `batch_*` tools.
- `mcp-twake-mail call <tool>` and `mcp-twake-mail tools` call the server's tools from a terminal or a script, with `--arg key=value` or `--json`, the result on stdout and an exit code per outcome. A write typed in a terminal is approved without a question (`--i` asks first); started by an agent it is refused; without a terminal it needs `--yes --as <name>` for a name allowed with `mcp-twake-mail allow-unattended <name>`.

## [4.3.0] - 2026-11-17

### Changed
- Approval prompts name only the configured signature: any other text after a `-- ` line is shown, and so is the quoted original of a reply. `update_draft` keeps the quote of a reply draft when its body changes, and does not add a signature the draft was made without (#31).

### Added
- `get_email` returns `messageId`, `inReplyTo` and `references`; `create_draft` takes `replyToEmailId` to thread a draft under an e-mail without handling Message-IDs (#30).
- `reply_draft` prepares a reply as a draft: `Re:` subject, threading headers, recipients (reply-all optional), signature, then the quoted original ("On …, X wrote:", in French with `USER_LANGUAGE=fr`) (#31).
- `create_draft`, `reply_draft` and `update_draft` attach files from the upload folder (`JMAP_UPLOAD_DIR`; by default an `Uploads` folder inside the download folder, created when needed, never the download folder itself): paths outside it, also through symbolic links, are refused before anything is uploaded; the approval prompt lists each file by its real name (links resolved, control characters removed) with its size, and a file that changes after approval is not sent; `update_draft` also removes attachments by name (#32).
- `set_mailbox_subscription` subscribes or unsubscribes existing folders (mail apps such as Thunderbird hide unsubscribed ones), under approval (#33).
- `search_emails` takes `participant` (an address, name or domain in From, To, Cc or Bcc), `cc`, `bcc` and `position`; results show Cc and the names of their mailboxes (#34).

### Fixed
- `list_mailboxes role=subscribed` returned nothing; it now lists the subscribed folders, and `role=unsubscribed` the hidden ones (#33).
- `search_emails` `before`/`after` read ISO 8601 only (a date alone is midnight UTC, a time without offset is UTC) and refuse anything else, such as `10/11/2026` or `2026-02-30`, instead of guessing; they are sent as UTC dates, which the server requires (a date like `2026-11-10` used to fail with "'/filter/after' property is not valid") (#34).

## [4.2.0] - 2026-11-11

### Added
- `download_attachment` takes `save: true` to keep any attachment on disk, whatever its size, and return its path instead of its content: an agent can then upload it to Twake Drive without passing it through the model. Saving still asks for the prior approval, which now names the folder.
- `JMAP_DOWNLOAD_DIR` sets the folder where attachments are saved (`~` is the home folder); `~/Downloads` by default.

## [4.1.1] - 2026-11-11

### Fixed
- `JMAP_TOKEN_COMMAND` runs through the system shell: `cmd.exe` on Windows, where `/bin/sh` does not exist and the server got no token, and `/bin/sh` on macOS and Linux as before.

## [4.1.0] - 2026-11-02

### Changed
- `download_attachment` no longer takes `saveToPath`: large files always go to `~/Downloads`, under the last segment of their name, in mode 600, and an existing file is kept. The tool is annotated as writing, and saving a file asks for the prior approval (`JMAP_APPROVAL`); small files returned inline do not.

## [4.0.0] - 2026-11-01

### Added
- Prior approval of every write by the user, asked by the server itself through MCP elicitation (`JMAP_APPROVAL=elicit`, the default). The 23 tools that send, draft, mark, move, label or delete show the exact action, with a unique reference, and act only on accept: sending tools show the e-mail as it will leave (sender, computed recipients, subject, text, attachments; the long signature is named, not repeated), the others the e-mails (sender, date, subject) and folders by name. Prompts in English or French (`USER_LANGUAGE`, `USER_TIMEZONE`), `JMAP_APPROVAL_TIMEOUT_MS`, `JMAP_APPROVAL_EXEMPT` (tools the user chooses to run without a prompt, empty by default).
- `scripts/live-approval.mjs`: live test of the approvals on a real account; it sends nothing and deletes its test draft.

### Changed
- **Breaking**: with an MCP client that does not support elicitation, write tools now return an error and do nothing. Set `JMAP_APPROVAL=client` to keep the 3.x behaviour when your client confirms writes itself.
- **Breaking**: `update_draft` replaces the draft with a new one (JMAP e-mails are immutable except keywords and mailboxes, RFC 8621) and returns its new `draftId` (and `previousDraftId`). A new `body` is plain text and gets the configured signature, like `create_draft`. Threading headers, attachments, folders and keywords are kept.

### Fixed
- `update_draft` failed on a real server (`invalidPatch`: it patched `bodyValues`, which JMAP forbids) and could not change the text of a draft.

## [3.0.0] - 2026-11-01

### Breaking
- OIDC redirect URIs must be loopback addresses with an explicit port (`http://localhost:<port>/callback`, `127.0.0.1` or `[::1]`, RFC 8252). Remote redirect URIs (ngrok tunnels) and `JMAP_OIDC_LOCAL_PORT` are no longer supported; the configuration reports them explicitly.

### Changed
- oauth-callback 3: the callback listener binds the redirect URI of the authorization request and checks its `state`; the code is exchanged on that exact redirect URI.
- Dependencies: openid-client 6.8.8, commander 15, @inquirer/prompts 8.7.5, open 11.0.4, eslint 10, vitest 5, @types/node 26; CI actions v7.

### Fixed
- The server and the CLI reported a stale hard-coded version (0.1.0): they now read package.json.

## [2.1.0] - 2026-10-31

### Added
- `JMAP_AUTH_METHOD=command`: the access token comes from an external broker (`JMAP_TOKEN_COMMAND`, raw token or JSON `{access_token, expires_at}`), refreshed before expiry.
- `create_draft` builds `multipart/alternative` drafts (plain text + HTML) from `body` or `htmlBody`, with the configured signature appended to both parts.
- Reply threading: `inReplyTo` sets both `In-Reply-To` and `References`.

### Changed
- Repository moved to the [LINAGORA organisation](https://github.com/linagora/mcp-twake-mail); README rewritten (Twake.ai positioning, installation for Claude Desktop, Claude Code and Hermes Agent, recommended drafts-only configuration).
- Community files: Code of Conduct, Security Policy, Contributing guide with DCO, issue and pull request templates, CI (Node 20 and 22) and Dependabot.

## [2.0.0] - 2026-01-31

### Added
- Draft management (`update_draft`, `send_draft`) and mailbox management (`create_mailbox`, `rename_mailbox`, `delete_mailbox`): 29 tools.

## [1.1.0] - 2026-01-31

### Added
- `forward_email` and batch operations (6 tools).

## [1.0.0] - 2026-01-30

### Added
- Initial release: 17 tools, Basic / Bearer / OIDC authentication, auto-discovery, Markdown signatures.
