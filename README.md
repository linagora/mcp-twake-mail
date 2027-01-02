# mcp-twake-mail

[![npm version](https://img.shields.io/npm/v/mcp-twake-mail)](https://www.npmjs.com/package/mcp-twake-mail)
[![CI](https://github.com/linagora/mcp-twake-mail/actions/workflows/ci.yml/badge.svg)](https://github.com/linagora/mcp-twake-mail/actions/workflows/ci.yml)
[![License: AGPL-3.0](https://img.shields.io/badge/License-AGPL--3.0-blue.svg)](LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg)](https://nodejs.org/)

**Give your AI assistant secure access to Twake Mail, the email service of the [Twake.ai](https://twake.ai) Digital Workplace.**

![Twake Mail](assets/twake-mail-screenshot.png)

## What is it?

`mcp-twake-mail` is a [Model Context Protocol](https://modelcontextprotocol.io) (MCP) server. MCP is the open standard that lets AI assistants (Claude Desktop, Claude Code, Hermes Agent, Cursor, VS Code and many others) use external tools. This server exposes your mailbox to the assistant as **33 tools**: read, search, write drafts, reply, organise, handle attachments.

It speaks **JMAP** ([RFC 8620](https://www.rfc-editor.org/rfc/rfc8620) / [RFC 8621](https://www.rfc-editor.org/rfc/rfc8621)), the modern email standard used by Twake Mail and Apache James, so it also works with any JMAP server (Stalwart, Cyrus IMAP, Fastmail…).

## Part of Twake.ai

[Twake.ai](https://twake.ai) is the truly open source and sovereign Digital Workplace developed by [LINAGORA](https://linagora.com): Twake Mail, Twake Calendar, Twake Drive, Twake Chat, Twake Space and Twake Visio with a single account, hosted in France or on your own infrastructure.

Five open source MCP servers connect AI assistants to the whole workplace:

| MCP server | Twake.ai service | Protocol |
|---|---|---|
| **mcp-twake-mail** (this project) | Twake Mail | JMAP |
| [mcp-twake-dav](https://github.com/linagora/mcp-twake-dav) | Twake Calendar and contacts | CalDAV / CardDAV |
| [mcp-twake-drive](https://github.com/linagora/mcp-twake-drive) | Twake Drive | cozy-stack API |
| [mcp-twake-chat](https://github.com/linagora/mcp-twake-chat) | Twake Chat | Matrix |
| [mcp-twake-space](https://github.com/linagora/mcp-twake-space) | Twake Space (team spaces) | Twake Space API |
| [mcp-twake-project](https://github.com/linagora/mcp-twake-project) | Twake Project (projects, boards, tasks) | Twake Project API |

Used together, they let one assistant prepare a meeting from the invitation, the related email thread, the chat discussion and the documents in the drive, without your data leaving your servers.

## What it brings

- **Triage and catch-up**: "What are my unread emails from this morning? Summarise the important ones."
- **Search across years of mail**: "Find the last exchange with the auditors about the 2026 accounts."
- **Writing help, you stay in control**: the assistant writes a reply as a **draft** (HTML + plain text, with your signature, correctly threaded); you review it and send it from Twake Mail.
- **Organisation**: move, label, mark as read, create folders, in batches of up to 50 emails.
- **Attachments**: list and download attachments so the assistant can read a PDF or a spreadsheet.
- **One approval for a series of writes**: for three writes or more (several forwards, drafts or moves), the assistant asks you once for the exact list with `approve_batch`. Each approved call then runs without another question, once, within 15 minutes, in the session that approved it; anything else, or anything changed since, asks as usual; not to be confused with the `batch_*` tools, which are one action on several e-mails (see [Approving a series of writes at once](#approving-a-series-of-writes-at-once)).
- **From the command line**: `npx mcp-twake-mail call <tool>` and `npx mcp-twake-mail tools` run every tool from a terminal or a script, with the server's configuration. A write you type in a terminal is approved without a question (`--i` asks first); a write started by an agent is refused, since agents write through their MCP tools, which ask you; without a terminal (cron), a write needs `--yes --as <name>`, for a name you allowed once in a terminal (see [From the command line](#from-the-command-line)).
- **Sovereignty**: the server runs next to your assistant and talks directly to your mail server. Pair it with a self-hosted or European AI model to keep the whole chain under your control.

## Features

### 34 MCP tools

| Category | Tools |
|---|---|
| Read | `get_email`, `get_email_labels`, `search_emails`, `get_thread`, `get_thread_emails` |
| Drafts | `create_draft`, `reply_draft`, `update_draft` |
| Send ⚠️ | `send_email`, `reply_email`, `forward_email`, `send_draft` |
| Organise | `mark_as_read`, `mark_as_unread`, `move_email`, `add_label`, `remove_label` |
| Batch (up to 50 emails) | `batch_mark_read`, `batch_mark_unread`, `batch_move`, `batch_add_label`, `batch_remove_label`, `batch_delete` ⚠️ |
| Mailboxes | `list_mailboxes`, `get_mailbox`, `create_mailbox`, `rename_mailbox`, `set_mailbox_subscription`, `delete_mailbox` ⚠️ |
| Delete ⚠️ | `delete_email` |
| Attachments | `get_attachments`, `get_attachment_files`, `download_attachment` |
| Approval | `approve_batch` (one approval for a series of writes, see [below](#approving-a-series-of-writes-at-once)) |

⚠️ = sends mail on your behalf or deletes data. Every tool carries MCP annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`).

**Every write is approved by you first.** Before a tool sends, drafts, marks, moves, labels, deletes or saves anything, the server itself shows you the exact action through MCP elicitation (see [Prior approval](#prior-approval)) and acts only on your explicit OK. Reading e-mails, threads and attachments needs no approval.

### Highlights

- **Four authentication methods**: Basic, Bearer token, OIDC with PKCE (enterprise SSO, automatic token refresh) and **token command** (short-lived tokens from an external broker).
- **Auto-discovery**: configure with just your email address (DNS SRV, `.well-known/jmap`, OAuth metadata).
- **Formatted e-mails**: the assistant writes `body` in Markdown (bold, lists, tables, links, quotes, code), and the e-mail leaves as `multipart/alternative`: that text, and an HTML version made from it, for drafts, sent e-mails, replies and the note of a forward. What is not Markdown stays as typed: line breaks, `5*3*2`, `\\server\share`, HTML tags; an image becomes a link. `htmlBody` replaces the HTML version. A draft opens in Twake Mail as if it had been written there: its empty lines stay, and its signature and quote are the ones its composer knows.
- **Threaded drafts**: `create_draft` threads replies with `replyToEmailId` (the e-mail answered) or `inReplyTo` (its Message-ID, which `get_email` returns as `messageId`), filling the `In-Reply-To` and `References` headers.
- **Replies**: `reply_draft` prepares an answer without sending it, and `reply_email` sends it: `Re:` subject, threading headers, recipients of the original (reply-all optional), your signature, then the quoted original ("On …, X wrote:", in French with `USER_LANGUAGE=fr`), which `quote: false` leaves out.
- **Attachments to read**: `get_attachment_files` gives the files of an e-mail, or those asked for, to the MCP client as embedded resources: nothing is written to the disk, so there is nothing to approve, and a client that keeps such files can open a PDF or a spreadsheet. One answer holds 5 MiB of files at most; a file left out is named with the reason, and the others still come. `download_attachment` with `save: true` saves one on this computer, whatever its size, once you approve it.
- **Attachments on drafts**: `create_draft`, `reply_draft` and `update_draft` attach files taken from the upload folder only (`JMAP_UPLOAD_DIR`); a path outside it, also through a symbolic link, is refused, and the approval prompt lists each file with its size.
- **Signatures**: drafts and sent e-mails carry the signature set in Twake Mail for the address that sends. One that starts with closing words and a `--` line of its own is taken from below that line: the server adds the delimiter, and the assistant writes the closing words. A Markdown file (`JMAP_SIGNATURE_PATH`), when there is one, takes its place.
- **Labels of Twake Mail**: `add_label` and `remove_label`, alone or in batches, take the name of a label as Twake Mail shows it. Only the label changes: the e-mail stays in its folder, read or not. A name that no label has is refused with the ones there are, since only you make one. `get_email`, `search_emails`, `get_thread_emails` and `get_email_labels` give the labels of each e-mail. `mailboxId` instead of `label` puts an e-mail in one more folder.
- **All exchanges with someone**: `search_emails participant=<address, name or domain>` finds it in From, To, Cc or Bcc, in every mailbox, with the mailbox names of each e-mail; narrow it with dates or a mailbox first, and page with `position: nextPosition` when every exchange is needed.
- **Search by subject**: `search_emails subject=P16` keeps only the e-mails whose subject holds every word asked, in any order, whatever their case, accents and punctuation (a phrase between quotes stays whole). Some servers, the JMAP server of Twake among them, also match parts of words: "P16" found "PR #163". The server's matches are read 500 at most per call to fill a page, so a page may come back short, or empty with a note that says why, while `hasMore` is true.
- **Hidden folders**: a folder you cannot see in Thunderbird may just be unsubscribed: `list_mailboxes role=unsubscribed` finds it, `set_mailbox_subscription` shows it again.
- **Light answers**: `search_emails` gives each e-mail's sender, subject, date, flags, mailbox names and a preview of at most 100 characters; `get_email` and `get_thread_emails` return the recipients and text of each e-mail, and its HTML only with `includeHtml: true`; `get_thread_emails` sends the latest 20 e-mails of a thread (`limit`), each without the text it quotes from earlier ones (`includeQuotes: true` keeps it) and cut after 5000 characters (`maxBodyChars`); `list_mailboxes` gives what it takes to find a folder (id, name, role, parent, counts, subscription), `get_mailbox` its rights, sort order and thread counts; the answers are compact JSON. A page of results, a newsletter or hundreds of folders no longer fill the model's context.
- **System folder protection**: Inbox, Sent, Drafts and Trash cannot be renamed or deleted.
- **Large attachments** (> 750 KB) are saved to disk instead of being returned inline, in `~/Downloads` or `JMAP_DOWNLOAD_DIR`. `save: true` keeps any attachment on disk, to upload it to Twake Drive for instance.
- HTTPS only; logs on stderr, never on the MCP channel.

## Requirements

- **Node.js** >= 20
- A **JMAP server**: Twake Mail, Apache James, Stalwart, Cyrus IMAP, Fastmail…
- An **MCP client**: Claude Desktop, Claude Code, Hermes Agent, Cursor, VS Code, or any MCP-compatible assistant

## Installation

### Quick start with mcp-twake-ai (recommended)

```bash
npx mcp-twake-ai setup
```

[mcp-twake-ai](https://github.com/linagora/mcp-twake-ai) sets up this server and the other Twake.ai MCP servers for your Twake.ai account: it asks for your email, signs you in at the Twake.ai identity provider (in the browser, or with a code over SSH), and finds the agents on your computer (Claude Code, Hermes, Claude Desktop, Cursor, VS Code) and the services of your account. It then installs pinned versions of the servers, writes their entries in each agent's configuration and checks that each server starts. For any other agent, `mcp-twake-ai export --agent <id>` writes the configuration files.

### Manual installation

**Interactive setup of this server only:**

```bash
npx mcp-twake-mail setup
```

The wizard discovers your JMAP server from your email address, asks for the authentication method and credentials, configures the default sender and signature, tests the connection, and can write the Claude Desktop configuration for you.

**Global install:**

```bash
npm install -g mcp-twake-mail
mcp-twake-mail check   # verify the configuration
```

**From source:**

```bash
git clone https://github.com/linagora/mcp-twake-mail.git
cd mcp-twake-mail
npm install
npm run build          # then run: node build/index.js
```

### CLI commands

| Command | Description |
|---|---|
| `mcp-twake-mail` | Start the MCP server (stdio) |
| `mcp-twake-mail setup` | Interactive configuration wizard |
| `mcp-twake-mail auth` | Re-run the OIDC authentication flow |
| `mcp-twake-mail check` | Verify the configuration and test the connection |

## Configuration

The server is configured through environment variables, usually set in your MCP client configuration.

### Authentication

| Method | Variables |
|---|---|
| **Basic** (default) | `JMAP_SESSION_URL`, `JMAP_USERNAME`, `JMAP_PASSWORD` |
| **Bearer** | `JMAP_SESSION_URL`, `JMAP_AUTH_METHOD=bearer`, `JMAP_TOKEN` |
| **OIDC** (PKCE S256) | `JMAP_SESSION_URL`, `JMAP_AUTH_METHOD=oidc`, `JMAP_OIDC_ISSUER`, `JMAP_OIDC_CLIENT_ID`, optional `JMAP_OIDC_SCOPE` (default `openid profile email offline_access`), `JMAP_OIDC_REDIRECT_URI` (loopback with a port, default `http://localhost:3000/callback`) |
| **Token command** | `JMAP_SESSION_URL`, `JMAP_AUTH_METHOD=command`, `JMAP_TOKEN_COMMAND` |

With **token command**, the server runs `JMAP_TOKEN_COMMAND` to get an access token, either raw on stdout or as JSON `{"access_token": "...", "expires_at": <epoch seconds>}`, and runs it again shortly before expiry. A single broker you control can then own the OIDC grant (and its refresh-token rotation) for several tools, and long-lived secrets stay out of the MCP client configuration.

For Twake.ai, [mcp-twake-ai](https://github.com/linagora/mcp-twake-ai) is that broker: `JMAP_TOKEN_COMMAND="/usr/local/bin/mcp-twake-ai token mail"`. Give the command with an absolute path, as some MCP clients do not see your `PATH`. It runs through the system shell (`sh`, or `cmd.exe` on Windows, where paths go in double quotes).

See [docs/oidc-configuration.md](docs/oidc-configuration.md) and [docs/auto-discovery.md](docs/auto-discovery.md).

### Identity, signature and other options

| Variable | Description | Default |
|---|---|---|
| `JMAP_DEFAULT_FROM` | Default sender address | default identity of the account |
| `JMAP_SIGNATURE_PATH` | Markdown signature file (inline HTML allowed) | signature set in Twake Mail |
| `JMAP_DOWNLOAD_DIR` | Folder where `download_attachment` saves files (`~` is your home folder) | `~/Downloads` |
| `JMAP_UPLOAD_DIR` | The only folder whose files `create_draft`, `reply_draft` and `update_draft` may attach (`~` is your home folder) | `Uploads` inside the download folder, created when needed |
| `JMAP_REQUEST_TIMEOUT` | Request timeout (ms) | `30000` |
| `LOG_LEVEL` | `fatal`, `error`, `warn`, `info`, `debug`, `trace` | `info` |
| `JMAP_APPROVAL` | `elicit`: the server asks you before every write; `client`: your MCP client confirms | `elicit` |
| `JMAP_APPROVAL_TIMEOUT_MS` | How long an approval prompt waits for your answer | `600000` |
| `JMAP_APPROVAL_EXEMPT` | Comma-separated tools you choose to run without a prompt (e.g. `create_draft` for a scheduled job that prepares drafts) | none |
| `USER_LANGUAGE` | Language of the approval prompts, `en` or `fr` | `en` |
| `USER_TIMEZONE` | IANA time zone of the dates shown in the prompts | system |

Example signature file:

```markdown
**Jane Doe**
Head of Operations, Example Corp
[jane.doe@example.com](mailto:jane.doe@example.com)
```

The file is read at startup: restart the server after editing it. The signature set in Twake Mail is read for each e-mail: a change there goes in the next one.

### Prior approval

With `JMAP_APPROVAL=elicit` (the default), every write tool sends the MCP client an [elicitation](https://modelcontextprotocol.io/specification/draft/client/elicitation) request before it acts, for instance:

```
Twake Mail: Send a reply
As: jane.doe@example.com (your account)
In reply to: Bob DURAND <bob.durand@example.com> · Budget 2027
From: Jane DOE <jane.doe@example.com>
To: Bob DURAND <bob.durand@example.com>
Cc: chloe.petit@example.com
Subject: Re: Budget 2027
Text:
Approved, thanks Bob.
[signature included]
[original message quoted]

Ref. 3f9a1c · Accept to do it now, refuse to cancel.
```

- Sending tools show the e-mail as it will leave: sender, the recipients the server computed (reply-all included), subject, text and attachments. Your signature, and the original that `reply_email` quotes, are named rather than repeated. `send_draft` reads the draft back first.
- An e-mail leaves in two versions, plain text and HTML, and most mail apps show the HTML one. When it does not say what the text says, the prompt shows it too, as text. What may hide, move or add words in it is told between `‹` and `›`: a tag, a style, an image, many empty lines. So is the address of a link, after its text, when that text does not show it.
- Characters that do not show, or that turn the text around them, are told as `�`, and long blanks between `‹` and `›`.
- Other tools list the e-mails they touch (sender, date, subject; at most 10 shown) and the folders by name.
- Claude Code shows four lines of a request and hides the rest. It gets the same request as a form: the first lines say what is done, and each line that follows is a field already at *yes*, so that you can read everything, in a window of 110 columns or more. Turn one to *no* to refuse the action; to accept it as it is, press ↑ twice from the first field, then Enter. The original of a reply or a forward is named there, not repeated.
- The server acts only on *accept*. A refusal, a dismissal, a timeout or an error sends and changes nothing, and the tool tells the assistant not to retry.
- A client without elicitation support gets an error and nothing is done. Set `JMAP_APPROVAL=client` only if your MCP client asks you to confirm every write tool itself.
- `JMAP_APPROVAL_EXEMPT` lets you lift the prompt for chosen tools only (empty by default).

### Using several accounts

The server serves **one account**: it fetches the JMAP session at `JMAP_SESSION_URL` and keeps the primary mail account of that session (`primaryAccounts["urn:ietf:params:jmap:mail"]`). The tools take no account: `list_mailboxes`, `search_emails`, `send_email`, the labels and the drafts all act on that account. The `from` parameter of the sending tools only chooses an identity that account may send as, not another mailbox.

To use two accounts, run two servers, each with its own name and environment, and let your MCP client start both:

```json
{
  "mcpServers": {
    "twake-mail-work": {
      "command": "npx",
      "args": ["-y", "mcp-twake-mail"],
      "env": {
        "JMAP_SESSION_URL": "https://jmap.example.com/jmap/session",
        "JMAP_AUTH_METHOD": "command",
        "JMAP_TOKEN_COMMAND": "/usr/local/bin/mcp-twake-ai token mail",
        "JMAP_DEFAULT_FROM": "jane.doe@example.com",
        "JMAP_SIGNATURE_PATH": "~/.mcp-twake-mail/work.md"
      }
    },
    "twake-mail-personal": {
      "command": "npx",
      "args": ["-y", "mcp-twake-mail"],
      "env": {
        "JMAP_SESSION_URL": "https://jmap.example.org/jmap/session",
        "JMAP_AUTH_METHOD": "oidc",
        "JMAP_OIDC_ISSUER": "https://sso.example.org",
        "JMAP_OIDC_CLIENT_ID": "my-personal-client",
        "JMAP_DEFAULT_FROM": "jane.doe@example.org",
        "JMAP_SIGNATURE_PATH": "~/.mcp-twake-mail/personal.md"
      }
    }
  }
}
```

The two accounts may live on different servers (different `JMAP_SESSION_URL`, issuer and client id) or on the same one: each instance still opens its own session with its own credentials. Everything else is per instance too: the signature file, `JMAP_DOWNLOAD_DIR`, `JMAP_APPROVAL` and `JMAP_APPROVAL_EXEMPT`. Most agents show the tools of each server under its name, so a request should name the mailbox it means ("my work inbox"), and each write is approved by the instance that would do it: its prompt names the account it acts as (`As: …`).

With [mcp-twake-ai](https://github.com/linagora/mcp-twake-ai), a sign-in holds one account, and signing in with another address replaces it (its Twake Drive, Chat and `setup --env` settings are left behind). Keep **one `TWAKE_AI_HOME` per account**, each with its own `login`:

```bash
TWAKE_AI_HOME=~/.twake-work     mcp-twake-ai login --email jane.doe@example.com
TWAKE_AI_HOME=~/.twake-personal mcp-twake-ai login --email jane.doe@example.org
```

Then set `TWAKE_AI_HOME` in each server entry, next to its `JMAP_SESSION_URL` and `JMAP_TOKEN_COMMAND="/usr/local/bin/mcp-twake-ai token mail"`, so that the token command reads the session of the right account. `mcp-twake-ai setup` and `export` write such entries themselves.

## Use it with your assistant

### Claude Desktop

Edit `claude_desktop_config.json` (macOS: `~/Library/Application Support/Claude/`, Linux: `~/.config/Claude/`, Windows: `%APPDATA%\Claude\`), then restart Claude Desktop:

```json
{
  "mcpServers": {
    "twake-mail": {
      "command": "npx",
      "args": ["-y", "mcp-twake-mail"],
      "env": {
        "JMAP_SESSION_URL": "https://jmap.example.com/jmap/session",
        "JMAP_AUTH_METHOD": "oidc",
        "JMAP_OIDC_ISSUER": "https://sso.example.com",
        "JMAP_OIDC_CLIENT_ID": "my-client-id",
        "JMAP_DEFAULT_FROM": "jane.doe@example.com",
        "JMAP_SIGNATURE_PATH": "~/.mcp-twake-mail/signature.md"
      }
    }
  }
}
```

### Claude Code

```bash
claude mcp add twake-mail --scope user \
  -e JMAP_SESSION_URL=https://jmap.example.com/jmap/session \
  -e JMAP_AUTH_METHOD=oidc \
  -e JMAP_OIDC_ISSUER=https://sso.example.com \
  -e JMAP_OIDC_CLIENT_ID=my-client-id \
  -- npx -y mcp-twake-mail
```

### Hermes Agent

```yaml
mcp_servers:
  twake_mail:
    command: npx
    args: ["-y", "mcp-twake-mail"]
    env:
      JMAP_SESSION_URL: https://jmap.example.com/jmap/session
      JMAP_AUTH_METHOD: command
      JMAP_TOKEN_COMMAND: /usr/local/bin/mcp-twake-ai token mail
      JMAP_SIGNATURE_PATH: ~/.mcp-twake-mail/signature.md
      JMAP_APPROVAL_TIMEOUT_MS: "330000"
      USER_LANGUAGE: fr
    timeout: 420            # longer than the approval wait
    elicitation:
      enabled: true
      timeout: 300
```

Hermes shows the approval prompts in the desktop app, the terminal or on your messaging platform, and declines them where nobody can answer (cron jobs, one-shot queries).

### Other MCP clients

Any client that can launch a stdio MCP server works: command `npx`, arguments `-y mcp-twake-mail`, and the environment variables above.

## From the command line

Every tool of this server can be called from a terminal or a script, with the same configuration (`JMAP_*` variables) as the server:

```sh
npx mcp-twake-mail tools                      # one line per tool
npx mcp-twake-mail call search_emails --arg participant=bob@example.com --arg limit=5
npx mcp-twake-mail call create_draft --json @draft.json
```

- `--arg key=value` is converted to the type the tool gives `key`; `--json` takes the whole arguments object (`@file`, or `-` for stdin). The result goes to stdout (`--json-output` for the raw result), everything else to stderr.
- Exit codes: 0 done, 1 the tool answered with an error, 2 wrong command or argument, 3 a write was not approved, 4 the server could not be reached.
- **Writes:** typed by you in a terminal, a write is approved without a question (`--i` asks first). Started by an agent (`CLAUDECODE` or `HERMES_HOME` set), a write is refused: agents write through their MCP tools, which ask you. Without a terminal (cron), a write is refused unless it passes `--yes --as <name>` for a name you allowed once, in a terminal, with `npx mcp-twake-mail allow-unattended <name>`. The allowed names are shared by the six Twake.ai servers, in `~/.config/twake-ai/cli.json` (`%USERPROFILE%\AppData\Roaming\twake-ai\cli.json` on Windows).
- These rules stop an agent that follows instructions; they cannot stop a program that hides that it is an agent, or rewrites `cli.json`, under your account.
- With [mcp-twake-ai](https://github.com/linagora/mcp-twake-ai), `npx mcp-twake-ai call mail …` does the same with your Twake.ai sign-in.

## Approving a series of writes at once

For three writes or more (several forwards, drafts or moves), an agent asks you once for the whole list with `approve_batch`: what they all share comes first, then what each one does. In Claude Code, each action has its own *yes* or *no*: you can refuse some of them and approve the others.

```
Twake Mail: Forward an e-mail (3 times)
As: jane.doe@example.com (your account)
To: accounts@example.com
Text: [original message quoted] ↵ [signature included]
❯ 1. Cloud Hosting:  Yes
                     Your invoice F-2100 is available │ Files: invoice-F-2100.pdf
  2. Blue Software:  Yes
                     Your invoice F-2101 is available │ Files: invoice-F-2101.pdf
  3. Atlas Tools:    No
                     Your invoice F-2102 is available │ Files: invoice-F-2102.pdf
```

- The original of a reply or a forward is named in a list, not repeated. Claude Code also gives the sender of an e-mail of your mailbox by name there, to keep it on one line: the address comes with any name that has more than letters, digits and simple signs, as it could pass for another one. The addresses you write to are always shown.
- Each call that then carries the `batchId` and matches an approved action exactly runs without another question, once, within 15 minutes. A call that is not in the list, or whose own approval text changed since you approved, asks as usual.
- An action too long to be read in a list (over 1,800 characters of its own) is left out, and asks on its own. A list holds 50 actions, or 12,000 characters: the agent asks again for the rest.
- A list with an action that cannot be done (a wrong argument, an e-mail that no longer exists) is refused before you are asked, and the agent told why.
- A batch belongs to the session that approved it, and is forgotten when that session ends. With `JMAP_APPROVAL=client`, there is no batch; a tool in `JMAP_APPROVAL_EXEMPT` is listed as asking nothing.

Not to be confused with the `batch_*` tools, which are one action on several e-mails.

## Recommended safe configuration

Keep `JMAP_APPROVAL=elicit` (the default): every e-mail sent in your name, and every other write, waits for your OK on the exact content. If you prefer that the assistant never sends at all (**drafts only**: you send from Twake Mail), filter out the sending and deleting tools in your MCP client, for example with Hermes Agent:

```yaml
    tools:
      exclude: [send_email, reply_email, forward_email, send_draft,
                delete_email, batch_delete, create_mailbox, rename_mailbox, delete_mailbox]
```

Email content is written by third parties: a message can contain instructions aimed at your assistant (prompt injection). Keep a human in the loop for every write action. See [SECURITY.md](SECURITY.md).

## Usage examples

- "What are my unread emails? Which ones need an answer today?"
- "Show me the whole thread about the budget meeting."
- "Prepare a draft reply to Pierre thanking him and proposing Tuesday at 10."
- "Move all newsletters from last week to the Archive folder."
- "Download the PDF attached to the last email from the accountant."
- "Create a folder called Projects / 2027."

## Architecture

```
MCP client ⇄ stdio (JSON-RPC) ⇄ mcp-twake-mail ⇄ HTTPS (JMAP) ⇄ Twake Mail / any JMAP server
```

Layers: Zod configuration with fail-fast validation, Pino logger on stderr, authentication (Basic, Bearer, OIDC with PKCE and refresh, token command), auto-discovery, JMAP client (session, batching, blob download), signature conversion, AI-friendly transformers, and the MCP tools.

## Development

```bash
npm install
npm run build    # compile TypeScript
npm test         # 700+ tests (Vitest), no real server needed
npm run dev      # watch mode
npm run lint
```

## Contributing

Contributions are welcome: read [CONTRIBUTING.md](CONTRIBUTING.md) and our [Code of Conduct](CODE_OF_CONDUCT.md). Please report vulnerabilities privately as described in [SECURITY.md](SECURITY.md). Release notes are in [CHANGELOG.md](CHANGELOG.md).

## License

Licensed under the **GNU Affero General Public License v3.0** ([AGPL-3.0](LICENSE)).

Copyright © 2026 [LINAGORA](https://linagora.com)

## About

`mcp-twake-mail` is developed by [LINAGORA](https://linagora.com), French open source software publisher, as part of [Twake.ai](https://twake.ai). For support, hosting or integration of Twake.ai and its AI connectors, contact LINAGORA at <https://linagora.com>.
