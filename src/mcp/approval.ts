/**
 * Prior approval of every write, asked by the server itself through MCP elicitation: the client shows
 * the user the exact action (the e-mail as it will leave: sender, recipients, subject, text,
 * attachments; or the e-mails and folders an operation touches) and the server acts only on an
 * explicit "accept". Fail closed: a client that cannot ask, a refusal, a timeout or an error means
 * nothing is sent or changed.
 */
import { randomBytes } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { JmapMethodError } from '@linagora/jmap-client-ts';
import type { JmapClient } from '../jmap/client.js';
import { readHtml, saysTheSame, tellBlanks } from './html-text.js';
import { htmlPage, inPlainFont, signedHtml } from './tools/draft-body.js';
import { humanSize } from './tools/files.js';
import { quoteAgain } from './tools/quote.js';
import { promptAddress, type Address } from './tools/reply.js';
import { asking, BATCH_REF, batchHook, batchMode, cutsRequests, inFields, plainQuestion, saysYes, written } from '../batch/index.js';
import type { Action as Shown, Answer, Described, Detail, Question } from '../batch/index.js';

export type ApprovalMode = 'elicit' | 'client';
export type Language = 'en' | 'fr';

const ACTIONS = {
  download_attachment: { en: 'Save an attachment on this computer', fr: 'Enregistrer une pièce jointe sur cet ordinateur' },
  send_email: { en: 'Send an e-mail', fr: 'Envoyer un e-mail' },
  reply_email: { en: 'Send a reply', fr: 'Envoyer une réponse' },
  forward_email: { en: 'Forward an e-mail', fr: 'Transférer un e-mail' },
  send_draft: { en: 'Send a draft', fr: 'Envoyer un brouillon' },
  create_draft: { en: 'Create a draft (not sent)', fr: 'Créer un brouillon (non envoyé)' },
  update_draft: { en: 'Change a draft (not sent)', fr: 'Modifier un brouillon (non envoyé)' },
  reply_draft: { en: 'Create a reply draft (not sent)', fr: 'Créer un brouillon de réponse (non envoyé)' },
  mark_as_read: { en: 'Mark as read', fr: 'Marquer comme lu' },
  mark_as_unread: { en: 'Mark as unread', fr: 'Marquer comme non lu' },
  delete_email: { en: 'Move to the trash', fr: 'Mettre à la corbeille' },
  delete_email_permanently: { en: 'Delete permanently (cannot be undone)', fr: 'Supprimer définitivement (irréversible)' },
  move_email: { en: 'Move an e-mail', fr: 'Déplacer un e-mail' },
  add_label: { en: 'Add a label', fr: 'Ajouter un libellé' },
  remove_label: { en: 'Remove a label', fr: 'Retirer un libellé' },
  batch_mark_read: { en: 'Mark e-mails as read', fr: 'Marquer des e-mails comme lus' },
  batch_mark_unread: { en: 'Mark e-mails as unread', fr: 'Marquer des e-mails comme non lus' },
  batch_move: { en: 'Move e-mails', fr: 'Déplacer des e-mails' },
  batch_delete: { en: 'Move e-mails to the trash', fr: 'Mettre des e-mails à la corbeille' },
  batch_delete_permanently: { en: 'Delete e-mails permanently (cannot be undone)', fr: 'Supprimer des e-mails définitivement (irréversible)' },
  batch_add_label: { en: 'Add a label to e-mails', fr: 'Ajouter un libellé à des e-mails' },
  batch_remove_label: { en: 'Remove a label from e-mails', fr: 'Retirer un libellé de e-mails' },
  create_mailbox: { en: 'Create a folder', fr: 'Créer un dossier' },
  rename_mailbox: { en: 'Rename a folder', fr: 'Renommer un dossier' },
  delete_mailbox: { en: 'Delete a folder', fr: 'Supprimer un dossier' },
  subscribe_mailbox: { en: 'Show folders in mail apps (subscribe)', fr: 'Afficher des dossiers dans les logiciels de messagerie (abonnement)' },
  unsubscribe_mailbox: { en: 'Hide folders from mail apps (unsubscribe)', fr: 'Masquer des dossiers dans les logiciels de messagerie (désabonnement)' },
} as const;

const LABELS = {
  en: {
    as: 'As', from: 'From', to: 'To', cc: 'Cc', bcc: 'Bcc', subject: 'Subject', text: 'Text', attachments: 'Attachments', in_reply_to: 'In reply to',
    email: 'E-mail', emails: 'E-mails', draft: 'Draft', changes: 'Changes', mailbox: 'Folder', label: 'Label', destination: 'Destination', name: 'Name',
    parent: 'Inside', contents: 'Contents', account: 'your account', ref: 'Ref.', footer: 'Accept to do it now, refuse to cancel.', more: 'more',
    leaves: 'leaves now in your name', signature: 'signature included', quoted: 'original message quoted', none: 'none',
    html: 'HTML version, the one most mail apps show', empty: 'empty',
  },
  fr: {
    as: 'En tant que', from: 'De', to: 'À', cc: 'Cc', bcc: 'Cci', subject: 'Objet', text: 'Texte', attachments: 'Pièces jointes', in_reply_to: 'En réponse à',
    email: 'E-mail', emails: 'E-mails', draft: 'Brouillon', changes: 'Changements', mailbox: 'Dossier', label: 'Libellé', destination: 'Destination', name: 'Nom',
    parent: 'Dans', contents: 'Contenu', account: 'votre compte', ref: 'Réf.', footer: 'Acceptez pour le faire maintenant, refusez pour annuler.', more: 'de plus',
    leaves: 'part maintenant en votre nom', signature: 'signature comprise', quoted: "message d'origine cité", none: 'aucun',
    html: 'Version HTML, celle que la plupart des messageries affichent', empty: 'vide',
  },
} as const;

/** Shorter labels, where one line is shown of each detail. */
const BRIEF = {
  en: { attachments: 'Files', html: 'HTML, as most read it' },
  fr: { attachments: 'PJ', html: 'HTML, le plus lu' },
} as const;

export type Action = keyof typeof ACTIONS;

/** The tools that ask through gate() before writing: the ones approve_batch accepts. */
export const WRITE_TOOLS = [
  'download_attachment',
  'send_email',
  'reply_email',
  'forward_email',
  'send_draft',
  'create_draft',
  'update_draft',
  'reply_draft',
  'mark_as_read',
  'mark_as_unread',
  'delete_email',
  'move_email',
  'add_label',
  'remove_label',
  'batch_mark_read',
  'batch_mark_unread',
  'batch_move',
  'batch_delete',
  'batch_add_label',
  'batch_remove_label',
  'create_mailbox',
  'rename_mailbox',
  'delete_mailbox',
  'set_mailbox_subscription',
] as const;

const NO_APPROVAL = { en: 'no approval asked: JMAP_APPROVAL_EXEMPT', fr: 'sans approbation : JMAP_APPROVAL_EXEMPT' } as const;
export type Label = keyof (typeof LABELS)['en'];

/** A label key and its value, or several things to name, one a line; then what is said instead in brief (null: nothing). */
export type ApprovalDetail = [label: Label, value: string | string[] | undefined, brief?: string | null];

export interface ApprovalRequest {
  action: Action;
  /** Undefined or empty values are left out. */
  details: ApprovalDetail[];
}

export interface ApprovalOptions {
  mode: ApprovalMode;
  language: Language;
  timeoutMs: number;
  /** Who the writes are made as (the account e-mail). */
  as?: string;
  timeZone?: string;
  /** Tools the user chose to run without a prompt (JMAP_APPROVAL_EXEMPT). */
  exempt?: string[];
}

interface Versions {
  text: string;
  html: string;
}

/** What the server itself put in an e-mail: long, and known to the user, it is named, not repeated. */
export interface Added {
  signature?: Versions;
  /** The original of a reply or a forward. */
  quoted?: Versions;
  /** Whether the text of the prompt gives that original all the same, unless it is brief. */
  quotedInText?: boolean;
  /** The subject of that original, which the prompt says already. */
  about?: string;
}

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean };

const MAX_TEXT = 3000;

/** Characters that show as nothing, or turn the text around them. The joiners and the variation selectors stay: emoji are made with them. */
const UNSEEN = /(?![\n\t]|\p{Join_Control}|[\ufe00-\ufe0f])[\p{Cs}\p{Cc}\p{DI}]/gu;

const titled = (what: string, language: Language): string => written(['Twake Mail', what], language);

/**
 * An e-mail of the mailbox without the address of its sender, under a name of Latin letters, digits and simple signs: nothing
 * in it passes for an address, nor for another detail.
 */
const nameAlone = (line: string): string => line.replace(/^((?:[\w \u00c0-\u017f\u0218-\u021b\u1e00-\u1eff'’&()/+!-]|\.(?= ))+) <[^<>\s]+> · /, '$1 · ');

/**
 * How much the prompt says. `brief`, for a list of actions or a client that shows one line of each detail: what the agent
 * wrote is whole, the original of a reply or a forward is named, not repeated. `line`, for a list in such a client, where an
 * e-mail has one line: its sender is named too.
 */
type Length = 'whole' | 'brief' | 'line';

function asShown(req: ApprovalRequest, { language, as }: Pick<ApprovalOptions, 'language' | 'as'>, length: Length): Shown {
  const L = LABELS[language];
  const brief = length !== 'whole';
  const details: Detail[] = as ? [[L.as, `${as} (${L.account})`]] : [];
  for (const [label, whole, short] of req.details) {
    const given = brief && short !== undefined ? short : whole;
    // Only the text of an e-mail has lines: a name or a subject, which may come from anyone, would add its own to the prompt
    const lines = [given ?? []].flat().map((item) => (label === 'text' || label === 'html' ? item : item.replace(/\s+/g, ' ').trim()));
    const items = length === 'line' && ['email', 'emails', 'draft', 'in_reply_to'].includes(label) ? lines.map(nameAlone) : lines;
    const raw = items.length > 1 ? items.map((item) => `• ${item}`).join('\n') : items[0];
    if (!raw) continue;
    const seen = tellBlanks(raw.replace(UNSEEN, '\u{fffd}'), language);
    const value = seen.length > MAX_TEXT ? `${seen.slice(0, MAX_TEXT)}… (+${seen.length - MAX_TEXT})` : seen;
    details.push([brief && (label === 'attachments' || label === 'html') ? BRIEF[language][label] : L[label], value]);
  }
  return { title: titled(ACTIONS[req.action][language], language), details };
}

export function approvalMessage(req: ApprovalRequest, opts: Pick<ApprovalOptions, 'language' | 'as'>, ref: string): string {
  const L = LABELS[opts.language];
  const { title, details } = asShown(req, opts, 'whole');
  return [title, ...details.map((detail) => written(detail, opts.language)), '', `${L.ref} ${ref} · ${L.footer}`].join('\n');
}

const addrs = (list: unknown) => (Array.isArray(list) && list.length ? (list as Address[]).map(promptAddress).join(', ') : undefined);

const unix = (text: string) => text.replace(/\r\n/g, '\n').trim();

/** A subject without the marks of a reply or a forward. */
const bareSubject = (subject: string) => subject.replace(/^(\s*(re|fwd?|tr)\s*:)+/i, '').trim();

/** A text with one piece of it, the last such, under its name: only that exact piece, what is written after it stays. */
function named(text: string, pieces: Iterable<string>, name: string): string {
  for (const piece of pieces) {
    const at = piece ? `\n${text}`.lastIndexOf(`\n${piece}`) : -1;
    if (at >= 0) return `${text.slice(0, at).trimEnd()}\n\n[${name}]${text.slice(at + piece.length)}`.trimStart();
  }
  return text;
}

/** What a piece may read like: its HTML depends on the page and on the font around it, the ones of the server or none. */
function* readings({ text, html }: Versions, type: string | undefined, language: Language): Generator<string> {
  if (type !== 'text/html') return yield unix(text);
  for (const own of [inPlainFont(html), html]) for (const page of [htmlPage(own), own]) yield readHtml(page, page, language);
}

export class Approver {
  constructor(
    private readonly server: McpServer['server'] | undefined,
    readonly opts: ApprovalOptions,
  ) {}

  label(key: Label): string {
    return LABELS[this.opts.language][key];
  }

  /** Whether the client shows one line of each detail. */
  private get cuts(): boolean {
    return cutsRequests(this.server?.getClientVersion());
  }

  date(iso?: string): string {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    const p = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', { timeZone: this.opts.timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
        .formatToParts(d)
        .map((x) => [x.type, x.value]),
    );
    return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
  }

  /** One version of an e-mail as text, all its parts, with what the server added to it (`-- ` delimiter, RFC 3676) named. */
  private version(parts: unknown, bodies: Record<string, { value: string } | undefined>, { signature, quoted }: Added): string | undefined {
    const { language } = this.opts;
    const texts = ((parts ?? []) as { partId?: string; type?: string; name?: string }[]).map(({ partId, type, name }) => {
      const value = bodies[partId ?? '']?.value;
      if (value === undefined) return `<${name ?? type}>`; // a picture between two texts
      let text = type === 'text/html' ? readHtml(value, quoted?.html, language) : unix(value);
      if (quoted) text = named(text, readings(quoted, type, language), this.label('quoted'));
      if (signature) text = named(text, readings({ text: `-- \n${signature.text}`, html: signedHtml('', signature.html) }, type, language), this.label('signature'));
      return text;
    });
    return texts.length ? texts.join('\n') : undefined;
  }

  /**
   * The e-mail as it will be stored or sent: sender, recipients, subject, text and attachments. Its HTML version leaves too,
   * and most mail apps show that one: it is added when it does not say what the text says.
   */
  message(e: Record<string, unknown>, { signature, quoted, quotedInText, about }: Added = {}): ApprovalDetail[] {
    const bodies = (e.bodyValues ?? {}) as Record<string, { value: string }>;
    const text = this.version(e.textBody, bodies, { signature, quoted });
    // An e-mail with one version has the same parts for both
    const html = text !== undefined && isDeepStrictEqual(e.textBody, e.htmlBody) ? undefined : this.version(e.htmlBody, bodies, { signature, quoted });
    const both = text !== undefined && html !== undefined;
    const shown = quotedInText ? this.version(e.textBody, bodies, { signature }) : text;
    const close = (version?: string) =>
      (['signature', 'quoted'] as const).reduce((all, key) => all?.replaceAll(`\n\n[${this.label(key)}]`, `\n[${this.label(key)}]`), version);
    const files = (e.attachments as { name?: string; size?: number }[] | undefined)?.map((a) =>
      typeof a.size === 'number' ? `${a.name ?? 'file'} (${humanSize(a.size)})` : (a.name ?? 'file'),
    );
    const other = html ?? Object.values(bodies)[0]?.value.trim();
    const from = (e.from ?? []) as Address[];
    const subject = String(e.subject ?? '');
    return [
      // the account is said already
      ['from', addrs(e.from), from.length === 1 && from[0].email === this.opts.as ? null : undefined],
      ['to', addrs(e.to)],
      ['cc', addrs(e.cc)],
      ['bcc', addrs(e.bcc)],
      ['subject', subject, about !== undefined && bareSubject(subject) === bareSubject(about) ? null : undefined],
      ['text', close(shown ?? other), close(text ?? other)],
      ['html', both && !saysTheSame(text, html) ? close(html) || `(${this.label('empty')})` : undefined],
      ['attachments', files?.length ? files.join(', ') : undefined],
    ];
  }

  /** A stored e-mail (a draft about to be sent), read back with its text. `signature` gives the one of who sends it. */
  async stored(jmap: JmapClient, id: string, signature: (sender?: string) => Versions | undefined): Promise<ApprovalDetail[]> {
    const res = await jmap
      .call('Email/get', {
        accountId: jmap.getPrimaryAccountId(),
        ids: [id],
        properties: ['from', 'to', 'cc', 'bcc', 'subject', 'threadId', 'inReplyTo', 'textBody', 'htmlBody', 'bodyValues', 'attachments'],
        fetchTextBodyValues: true,
        fetchHTMLBodyValues: true,
      })
      .catch((error: unknown) => {
        // the server refused to read it: the draft is named by its id
        if (error instanceof JmapMethodError) return null;
        throw error;
      });
    const e = res?.list[0];
    if (!e) return [['draft', id]];
    return this.message(e, { signature: signature(e.from?.[0]?.email), quoted: await quoteAgain(jmap, e, this.opts), quotedInText: true });
  }

  /** "Bob DURAND <bob@…> · 2026-10-30 14:02 · Subject" for each e-mail (at most 10). */
  async emails(jmap: JmapClient, ids: string[]): Promise<string[]> {
    const shown = ids.slice(0, 10);
    let lines = shown;
    try {
      const { list } = await jmap.call('Email/get', { accountId: jmap.getPrimaryAccountId(), ids: shown, properties: ['subject', 'from', 'receivedAt'] });
      const byId = new Map(list.map((m) => [m.id, m]));
      lines = shown.map((id) => {
        const m = byId.get(id);
        return m ? [m.from?.length ? promptAddress(m.from[0]) : '?', this.date(m.receivedAt), m.subject || '(no subject)'].filter(Boolean).join(' · ') : id;
      });
    } catch {
      // the ids are shown instead
    }
    if (ids.length > shown.length) lines.push(`… ${ids.length - shown.length} ${this.label('more')}`);
    return lines;
  }

  /** Folder name (full path when it has parents), else its id. */
  async mailbox(jmap: JmapClient, id: string): Promise<string> {
    try {
      const { list } = await jmap.call('Mailbox/get', { accountId: jmap.getPrimaryAccountId(), properties: ['name', 'parentId'] });
      const byId = new Map(list.map((m) => [m.id, m]));
      const parts: string[] = [];
      for (let m = byId.get(id), n = 0; m && n < 10; m = m.parentId ? byId.get(m.parentId) : undefined, n++) parts.unshift(m.name);
      return parts.length ? parts.join(' / ') : id;
    } catch {
      return id;
    }
  }

  /**
   * Ask the user. Returns null when they accepted (go ahead), or the tool result to send back when
   * nothing must be written. The details are computed only when the user is actually asked.
   */
  async gate(tool: string, request: () => Promise<ApprovalRequest> | ApprovalRequest): Promise<ToolResult | null> {
    const { language, mode } = this.opts;
    const exempt = this.opts.exempt?.includes(tool) ?? false;
    let req: ApprovalRequest | undefined;
    // inside a batch only (the description may read the account): a call approved in a batch whose text did not
    // change goes through; approve_batch describing it stops here. An exempted tool is listed as asking nothing.
    const batch = batchMode();
    if (batch) {
      const title = titled(`${tool} (${NO_APPROVAL[language]})`, language);
      let described: Described = { title, details: [], text: exempt ? title : '' };
      try {
        if (!exempt) {
          req = await request();
          described = { ...asShown(req, this.opts, this.cuts ? 'line' : 'brief'), text: approvalMessage(req, this.opts, BATCH_REF) };
        }
      } catch (error) {
        if (batch === 'capture') throw error;
      }
      if (batchHook(() => described) === 'approved') return null;
    }
    if (mode === 'client' || exempt) return null;
    if (!this.server?.getClientCapabilities()?.elicitation) {
      return {
        content: [
          {
            type: 'text',
            text:
              'Not done: this MCP client cannot ask the user for approval (no elicitation support), so mcp-twake-mail refuses to send or change anything. ' +
              'Use a client that supports elicitation, or set JMAP_APPROVAL=client only if the client itself confirms every write tool with the user.',
          },
        ],
        isError: true,
      };
    }
    let answer: Answer = { action: 'cancel' };
    try {
      req ??= await request();
      const question = this.cuts
        ? inFields(asShown(req, this.opts, 'brief'), language)
        : plainQuestion(approvalMessage(req, this.opts, randomBytes(3).toString('hex')));
      asking();
      answer = await this.ask(question);
      if (saysYes(answer, question)) return null;
    } catch {
      // what the action touches could not be read: nobody was asked, nothing is done
    }
    return {
      content: [
        {
          type: 'text',
          text:
            answer.action === 'cancel'
              ? 'Not done: no answer to the approval request (dismissed, timed out or nobody available), nothing was sent or changed. Do not retry on your own.'
              : 'Not done: the user refused this action, nothing was sent or changed. Do not retry unless they ask again.',
        },
      ],
    };
  }

  /** Puts a question to the user, one action or a batch: a request that fails, or that nobody answers, is a cancel. */
  async ask(question: Question): Promise<Answer> {
    if (!this.server) return { action: 'cancel' };
    try {
      const { action, content } = await this.server.elicitInput({ mode: 'form', ...question }, { timeout: this.opts.timeoutMs });
      return { action, content };
    } catch {
      return { action: 'cancel' };
    }
  }
}

const approvers = new WeakMap<object, Approver>();

export function setApprover(server: McpServer, opts: ApprovalOptions): Approver {
  const a = new Approver((server as { server?: McpServer['server'] }).server, opts);
  approvers.set(server, a);
  return a;
}

/** The server's approver; one that was never configured asks with the defaults (fail closed). */
export function approverFor(server: McpServer): Approver {
  return approvers.get(server) ?? setApprover(server, { mode: 'elicit', language: 'en', timeoutMs: 600_000 });
}
