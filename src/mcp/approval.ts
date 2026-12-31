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
import { BATCH_REF, batchHook, batchMode } from '../batch/index.js';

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

export interface ApprovalRequest {
  action: Action;
  /** [label key, value], or several things to name, one a line; undefined or empty values are left out. */
  details: [Label, string | string[] | undefined][];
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
  /** Whether the text of the prompt gives that original all the same. */
  quotedInText?: boolean;
}

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean };

const MAX_TEXT = 3000;

/** Characters that show as nothing, or turn the text around them. The joiners and the variation selectors stay: emoji are made with them. */
const UNSEEN = /(?![\n\t]|\p{Join_Control}|[\ufe00-\ufe0f])[\p{Cs}\p{Cc}\p{DI}]/gu;

export function approvalMessage(req: ApprovalRequest, opts: Pick<ApprovalOptions, 'language' | 'as'>, ref: string): string {
  const L = LABELS[opts.language];
  const sep = opts.language === 'fr' ? ' : ' : ': ';
  const lines = [`Twake Mail${sep}${ACTIONS[req.action][opts.language]}`];
  if (opts.as) lines.push(`${L.as}${sep}${opts.as} (${L.account})`);
  for (const [label, given] of req.details) {
    // Only the text of an e-mail has lines: a name or a subject, which may come from anyone, would add its own to the prompt
    const items = [given ?? []].flat().map((item) => (label === 'text' || label === 'html' ? item : item.replace(/\s+/g, ' ').trim()));
    const raw = items.length > 1 ? items.map((item) => `• ${item}`).join('\n') : items[0];
    if (!raw) continue;
    const seen = tellBlanks(raw.replace(UNSEEN, '\u{fffd}'), opts.language);
    const value = seen.length > MAX_TEXT ? `${seen.slice(0, MAX_TEXT)}… (+${seen.length - MAX_TEXT})` : seen;
    lines.push(value.includes('\n') ? `${L[label]}${sep}\n${value}` : `${L[label]}${sep}${value}`);
  }
  lines.push('', `${L.ref} ${ref} · ${L.footer}`);
  return lines.join('\n');
}

const addrs = (list: unknown) => (Array.isArray(list) && list.length ? (list as Address[]).map(promptAddress).join(', ') : undefined);

const unix = (text: string) => text.replace(/\r\n/g, '\n').trim();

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
  message(e: Record<string, unknown>, { signature, quoted, quotedInText }: Added = {}): [Label, string | undefined][] {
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
    return [
      ['from', addrs(e.from)],
      ['to', addrs(e.to)],
      ['cc', addrs(e.cc)],
      ['bcc', addrs(e.bcc)],
      ['subject', String(e.subject ?? '')],
      ['text', close(shown ?? html ?? Object.values(bodies)[0]?.value.trim())],
      ['html', both && !saysTheSame(text, html) ? close(html) || `(${this.label('empty')})` : undefined],
      ['attachments', files?.length ? files.join(', ') : undefined],
    ];
  }

  /** A stored e-mail (a draft about to be sent), read back with its text. `signature` gives the one of who sends it. */
  async stored(jmap: JmapClient, id: string, signature: (sender?: string) => Versions | undefined): Promise<[Label, string | undefined][]> {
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
    // inside a batch only (the description may read the account): a call approved in a batch whose text did not
    // change goes through; approve_batch describing it stops here. An exempted tool is listed as asking nothing.
    let described: ApprovalRequest | undefined;
    const mode = batchMode();
    if (mode) {
      let text = '';
      try {
        if (this.opts.exempt?.includes(tool)) text = `Twake Mail${this.opts.language === 'fr' ? ' : ' : ': '}${tool} (${NO_APPROVAL[this.opts.language]})`;
        else text = approvalMessage((described = await request()), this.opts, BATCH_REF);
      } catch (error) {
        if (mode === 'capture') throw error;
      }
      if (batchHook(() => text) === 'approved') return null;
    }
    if (this.opts.mode === 'client' || this.opts.exempt?.includes(tool)) return null;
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
    const ref = randomBytes(3).toString('hex');
    let action: string;
    try {
      const req = described ?? (await request());
      const res = await this.server.elicitInput(
        { mode: 'form', message: approvalMessage(req, this.opts, ref), requestedSchema: { type: 'object', properties: {} } },
        { timeout: this.opts.timeoutMs },
      );
      action = res.action;
    } catch {
      action = 'cancel';
    }
    if (action === 'accept') return null;
    return {
      content: [
        {
          type: 'text',
          text:
            action === 'decline'
              ? 'Not done: the user refused this action, nothing was sent or changed. Do not retry unless they ask again.'
              : 'Not done: no answer to the approval request (dismissed, timed out or nobody available), nothing was sent or changed. Do not retry on your own.',
        },
      ],
    };
  }

  /** The batch question (approve_batch): accepted or not, with the same request and timeout as gate. */
  async confirmText(message: string): Promise<boolean> {
    if (this.opts.mode === 'client' || !this.server?.getClientCapabilities()?.elicitation) return false;
    try {
      const res = await this.server.elicitInput({ mode: 'form', message, requestedSchema: { type: 'object', properties: {} } }, { timeout: this.opts.timeoutMs });
      return res.action === 'accept';
    } catch {
      return false;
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
