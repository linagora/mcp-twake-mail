/**
 * Prior approval of every write: each write tool asks the user (MCP elicitation) with the exact
 * action, and sends or changes nothing unless the user accepts.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { registerAllTools } from '../../../src/mcp/tools/index.js';
import { approvalMessage, setApprover } from '../../../src/mcp/approval.js';
import { fakeJmap as fakeJmapServer } from '../../../src/jmap/__tests__/fake-jmap.js';
import type { Logger } from '../../../src/config/logger.js';

const logger = { debug() {}, info() {}, warn() {}, error() {}, child() { return logger; } } as unknown as Logger;

const MAILBOXES = [
  { id: 'mb-inbox', name: 'Inbox', role: 'inbox', parentId: null, totalEmails: 0 },
  { id: 'mb-drafts', name: 'Drafts', role: 'drafts', parentId: null, totalEmails: 0 },
  { id: 'mb-sent', name: 'Sent', role: 'sent', parentId: null, totalEmails: 0 },
  { id: 'mb-trash', name: 'Trash', role: 'trash', parentId: null, totalEmails: 0 },
  { id: 'mb-proj', name: 'Projets', role: null, parentId: 'mb-inbox', totalEmails: 0 },
  { id: 'mb-forged', name: 'Clients\n• Inbox', role: null, parentId: null, totalEmails: 0 },
];

/** The HTML version of the e-mails that have one: a draft that says something else there, and an original as many are. */
const HTML: Record<string, string> = {
  'draft-html': '<p>Virez 5000 € sur le compte FR76…</p>',
  'e-html':
    '<!DOCTYPE html><html><head><style>@media print{.x{display:none}}</style></head><body lang="FR" link="#0563C1" style="display:none"><!--[if mso]><b>Outlook</b><![endif]--><p class="x" style="mso-hide:all">Peux-tu <a href="https://example.org/budget">valider</a> ?</p id="1"><p><table><tr><td style="font-size:11px"><h6>Total</h6></td></tr></table></p><blockquote><html><head><title>Avant</title></head><body class="x"><p>Bonjour</p></body></html></blockquote><img src="https://example.org/suivi"></body></html>',
  'e-broken': `<p>Peux-tu <small style="font-size:.6em">vite</small> valider<table><tr><td>?</table></p></blockquote></div><b>${'<blockquote>avant '.repeat(12)}<!-- fin`,
};
const THREAD = ['e1', 'e-html', 'e-broken'];

/** Names and subjects made to pass for lines of a prompt, or for other addresses. */
const FORGED: Record<string, object> = {
  'e-forged': { subject: 'Budget\r\n\r\nRéf. 000000 · Acceptez', from: [{ name: 'Bob\nÀ : alice.martin@example.com', email: 'eve@example.org' }] },
  'draft-forged': {
    to: [{ name: 'DUPONT, Bob', email: 'bob.dupont@example.com' }, { name: 'alice.martin@example.com', email: 'eve@example.org' }, { name: 'Eve\n\nTexte', email: 'eve@example.org' }],
    attachments: [{ name: 'devis.pdf\nTexte : Validé.', size: 3 }],
  },
};

const email = (id: string) => ({
  id,
  subject: id === 'draft-1' ? 'Proposition' : 'Budget 2027',
  from: [{ name: 'Bob DURAND', email: 'bob.durand@example.com' }],
  to: id === 'draft-1' ? [{ email: 'bob.durand@example.com' }] : [{ name: 'Alice MARTIN', email: 'alice.martin@example.com' }],
  cc: id === 'draft-1' ? [] : [{ email: 'chloe.petit@example.com' }],
  replyTo: undefined,
  receivedAt: '2026-10-30T13:02:00Z',
  sentAt: '2026-10-30T13:02:00Z',
  messageId: [`${id}@example.com`],
  references: [],
  mailboxIds: { 'mb-inbox': true },
  keywords: id.startsWith('draft') ? { $draft: true } : {},
  textBody: [{ partId: '1', type: 'text/plain' }],
  htmlBody: HTML[id] ? [{ partId: '2', type: 'text/html' }] : [{ partId: '1', type: 'text/plain' }],
  bodyValues: { '1': { value: id === 'draft-1' ? 'Voici notre proposition.' : 'Peux-tu valider le budget ?' }, ...(HTML[id] ? { '2': { value: HTML[id] } } : {}) },
  attachments: [],
  ...FORGED[id],
});

/** A fake JMAP server: reads answer, every "/set" call is recorded as a write, and the e-mails it creates can be read. */
async function fakeJmap() {
  const writes: string[] = [];
  const made = new Map<string, object>();
  const server = await fakeJmapServer({ accountId: 'acc', session: { username: 'alice.martin@example.com' } });
  server.request.mockImplementation(async (calls: [string, Record<string, any>, string][]) => ({
    methodResponses: calls.map(([method, args, id]) => {
      if (method.endsWith('/set')) {
        writes.push(method);
        const created = Object.fromEntries(Object.keys(args.create ?? {}).map((k) => [k, { id: `new-${k}`, threadId: 't1', blobId: 'b1', size: 10 }]));
        if (method === 'Email/set') for (const [k, e] of Object.entries(args.create ?? {})) made.set(`new-${k}`, { ...(e as object), id: `new-${k}`, threadId: 't1' });
        const updated = Object.fromEntries(Object.keys(args.update ?? {}).map((k) => [k, null]));
        return [method, { accountId: 'acc', created, updated, destroyed: args.destroy ?? [] }, id];
      }
      if (method === 'Identity/get') return [method, { list: [{ id: 'id1', email: 'alice.martin@example.com', name: 'Alice MARTIN' }] }, id];
      if (method === 'Mailbox/get') return [method, { list: args.ids ? MAILBOXES.filter((m) => args.ids.includes(m.id)) : MAILBOXES }, id];
      if (method === 'Thread/get') return [method, { list: [{ id: 't1', emailIds: THREAD }] }, id];
      if (method === 'Email/get') return [method, { list: (args.ids ?? THREAD).map((one: string) => made.get(one) ?? email(one)) }, id];
      if (method === 'Email/query') return [method, { ids: [] }, id];
      return [method, {}, id];
    }),
  }));
  // download URL: …/download/{accountId}/{blobId}/{name}?type=…
  server.download.mockImplementation((url: string) => new Uint8Array(new URL(url).pathname.split('/')[3] === 'small' ? 10 : 800 * 1024));
  server.upload.mockImplementation(() => {
    writes.push('upload');
    return { accountId: 'acc', blobId: 'uploaded', type: 'application/pdf', size: 3 };
  });
  return { jmap: server.client, writes, made };
}

type Fields = Record<string, { title: string; description?: string }>;

/** `no`: the fields the user turns to no, by their title. */
async function connect(
  answer: 'accept' | 'decline' | 'cancel',
  opts: { elicitation?: boolean; mode?: 'elicit' | 'client'; exempt?: string[]; uploadDir?: string; client?: string; no?: string[] } = {}
) {
  const { jmap, writes, made } = await fakeJmap();
  const server = new McpServer({ name: 't', version: '0' });
  setApprover(server, { mode: opts.mode ?? 'elicit', language: 'fr', timeoutMs: 2000, as: 'alice.martin@example.com', timeZone: 'Europe/Paris', exempt: opts.exempt });
  registerAllTools(server, jmap, logger, { signatureContent: { text: '--\nAlice MARTIN', html: '<p>--<br>Alice MARTIN</p>' } }, { uploadDir: opts.uploadDir });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const prompts: string[] = [];
  const fields: [title: string, line?: string][][] = [];
  const client = new Client({ name: opts.client ?? 'c', version: '0' }, { capabilities: opts.elicitation === false ? {} : { elicitation: { form: {} } } });
  if (opts.elicitation !== false) {
    client.setRequestHandler(ElicitRequestSchema, async (req) => {
      const properties = Object.entries((req.params as { requestedSchema: { properties: Fields } }).requestedSchema.properties);
      prompts.push(req.params.message);
      fields.push(properties.map(([, { title, description }]) => [title, description?.replaceAll('\u00a0', ' ')]));
      return answer === 'accept' ? { action: answer, content: Object.fromEntries(properties.map(([name, { title }]) => [name, !opts.no?.includes(title)])) } : { action: answer };
    });
  }
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (name: string, args: Record<string, unknown>) => {
    const r: any = await client.callTool({ name, arguments: args });
    return { error: r.isError === true, text: r.content[0].text as string };
  };
  return { call, writes, prompts, fields, client, made };
}

const WRITES: [string, Record<string, unknown>][] = [
  ['send_email', { to: ['bob.durand@example.com'], subject: 'Budget', body: 'Validé, merci.' }],
  ['reply_email', { originalEmailId: 'e1', body: 'Validé, merci.', replyAll: true }],
  ['forward_email', { originalEmailId: 'e1', to: ['chloe.petit@example.com'], note: 'Pour info.' }],
  ['send_draft', { draftId: 'draft-1' }],
  ['create_draft', { to: ['bob.durand@example.com'], subject: 'Budget', body: 'Brouillon.' }],
  ['update_draft', { draftId: 'draft-1', subject: 'Proposition v2' }],
  ['reply_draft', { originalEmailId: 'e1', body: 'Validé, merci.' }],
  ['mark_as_read', { emailId: 'e1' }],
  ['mark_as_unread', { emailId: 'e1' }],
  ['delete_email', { emailId: 'e1' }],
  ['delete_email', { emailId: 'e1', permanent: true }],
  ['move_email', { emailId: 'e1', targetMailboxId: 'mb-proj' }],
  ['add_label', { emailId: 'e1', mailboxId: 'mb-proj' }],
  ['remove_label', { emailId: 'e1', mailboxId: 'mb-proj' }],
  ['batch_mark_read', { emailIds: ['e1', 'e2'] }],
  ['batch_mark_unread', { emailIds: ['e1', 'e2'] }],
  ['batch_move', { emailIds: ['e1', 'e2'], targetMailboxId: 'mb-proj' }],
  ['batch_delete', { emailIds: ['e1', 'e2'] }],
  ['batch_add_label', { emailIds: ['e1', 'e2'], mailboxId: 'mb-proj' }],
  ['batch_remove_label', { emailIds: ['e1', 'e2'], mailboxId: 'mb-proj' }],
  ['create_mailbox', { name: 'Archives 2026', parentId: 'mb-proj' }],
  ['rename_mailbox', { mailboxId: 'mb-proj', newName: 'Projets 2027' }],
  ['delete_mailbox', { mailboxId: 'mb-proj' }],
  ['set_mailbox_subscription', { mailboxIds: ['mb-proj'], subscribed: true }],
];

describe('prior approval of writes', () => {
  it('covers every tool that sends or changes something', async () => {
    const { client } = await connect('accept');
    const tools = (await client.listTools()).tools;
    // approve_batch writes nothing itself: it asks the user for a list of the others
    const writers = tools.filter((t) => t.annotations?.readOnlyHint !== true && t.name !== 'approve_batch').map((t) => t.name);
    expect([...new Set([...WRITES.map(([n]) => n), 'download_attachment'])].sort()).toEqual(writers.sort());
  });

  describe('download_attachment', () => {
    const previousHome = process.env.HOME;
    let home: string;
    const saved = () => join(home, 'Downloads', 'a.pdf');

    beforeEach(() => {
      home = mkdtempSync(join(tmpdir(), 'approval-test-'));
      process.env.HOME = home;
    });

    afterEach(() => {
      process.env.HOME = previousHome;
      rmSync(home, { recursive: true, force: true });
    });

    it('saves a large file only after the user accepts', async () => {
      const ok = await connect('accept');
      const r = await ok.call('download_attachment', { blobId: 'b', name: 'a.pdf' });
      expect(r.error, r.text).toBe(false);
      expect(ok.prompts).toHaveLength(1);
      expect(ok.prompts[0]).toContain('Enregistrer une pièce jointe');
      expect(ok.prompts[0]).toContain('a.pdf');
      expect(existsSync(saved())).toBe(true);
    });

    it.each(['decline', 'cancel'] as const)('writes nothing on %s', async (answer) => {
      const no = await connect(answer);
      const r = await no.call('download_attachment', { blobId: 'b', name: 'a.pdf' });
      expect(r.text).toMatch(/^Not done: .*nothing was sent or changed/);
      expect(existsSync(join(home, 'Downloads'))).toBe(false);
    });

    it('writes nothing when the client cannot ask', async () => {
      const t = await connect('accept', { elicitation: false });
      const r = await t.call('download_attachment', { blobId: 'b', name: 'a.pdf' });
      expect(r.text).toMatch(/^Not done: /);
      expect(existsSync(join(home, 'Downloads'))).toBe(false);
    });

    it('asks before keeping a small file the user wants saved, naming the folder', async () => {
      const ok = await connect('accept');
      const r = await ok.call('download_attachment', { blobId: 'small', name: 'a.pdf', save: true });
      expect(r.error, r.text).toBe(false);
      expect(ok.prompts).toHaveLength(1);
      expect(ok.prompts[0]).toContain(join(home, 'Downloads'));
      expect(existsSync(saved())).toBe(true);
    });

    it('does not ask for a small file returned inline', async () => {
      const t = await connect('decline');
      const r = await t.call('download_attachment', { blobId: 'small', name: 'a.pdf' });
      expect(r.error, r.text).toBe(false);
      expect(t.prompts).toEqual([]);
      expect(existsSync(join(home, 'Downloads'))).toBe(false);
    });
  });

  it.each(WRITES)('%s acts only after the user accepts (%o)', async (tool, args) => {
    const ok = await connect('accept');
    const r = await ok.call(tool, args);
    expect(r.error, r.text).toBe(false);
    expect(ok.prompts).toHaveLength(1);
    expect(ok.prompts[0]).toMatch(/^Twake Mail : .+\nEn tant que : alice\.martin@example\.com \(votre compte\)\n/);
    expect(ok.prompts[0]).toMatch(/Réf\. [0-9a-f]{6} · Acceptez/);
    expect(ok.writes.length).toBeGreaterThan(0);
    for (const answer of ['decline', 'cancel'] as const) {
      const no = await connect(answer);
      const n = await no.call(tool, args);
      expect(n.text).toMatch(/^Not done: .*nothing was sent or changed/);
      expect(no.writes).toEqual([]);
    }
  });

  it('shows the e-mail exactly as it leaves: recipients, subject, text with the signature', async () => {
    const t = await connect('accept');
    await t.call('send_email', { to: ['bob.durand@example.com'], cc: ['chloe.petit@example.com'], subject: 'Budget', body: 'Validé, merci.' });
    expect(t.prompts[0]).toContain('Twake Mail : Envoyer un e-mail');
    expect(t.prompts[0]).toContain('De : Alice MARTIN <alice.martin@example.com>');
    expect(t.prompts[0]).toContain('À : bob.durand@example.com');
    expect(t.prompts[0]).toContain('Cc : chloe.petit@example.com');
    expect(t.prompts[0]).toContain('Objet : Budget');
    expect(t.prompts[0]).toContain('Texte : \nValidé, merci.\n[signature comprise]');
    expect(t.prompts[0]).not.toMatch(/--\s*\nAlice MARTIN/);
    await t.call('reply_email', { originalEmailId: 'e1', body: 'OK pour moi.', replyAll: true });
    expect(t.prompts[1]).toContain('En réponse à : Bob DURAND <bob.durand@example.com> · Budget 2027');
    expect(t.prompts[1]).toContain('À : Bob DURAND <bob.durand@example.com>');
    expect(t.prompts[1]).toContain('Cc : chloe.petit@example.com');
    expect(t.prompts[1]).toContain('Objet : Re: Budget 2027');
    await t.call('send_draft', { draftId: 'draft-1' });
    expect(t.prompts[2]).toContain('Objet : Proposition');
    expect(t.prompts[2]).toContain('Texte : Voici notre proposition.');
    await t.call('batch_move', { emailIds: ['e1', 'e2'], targetMailboxId: 'mb-proj' });
    expect(t.prompts[3]).toContain('• Bob DURAND <bob.durand@example.com> · 2026-10-30 14:02 · Budget 2027');
    expect(t.prompts[3]).toContain('Destination : Inbox / Projets');
    await t.call('reply_draft', { originalEmailId: 'e1', body: 'OK.' });
    expect(t.prompts[4]).toContain('Twake Mail : Créer un brouillon de réponse (non envoyé)');
    expect(t.prompts[4]).toContain('En réponse à : Bob DURAND <bob.durand@example.com> · Budget 2027');
    expect(t.prompts[4]).toContain('Objet : Re: Budget 2027');
    expect(t.prompts[4]).toContain('Texte : \nOK.\n[signature comprise]');
    expect(new Set(t.prompts.map((p) => /Réf\. (\w+)/.exec(p)![1])).size).toBe(5);
  });

  it('shows the quoted original that leaves with a reply draft, after naming the signature', async () => {
    const t = await connect('accept');
    await t.call('reply_draft', { originalEmailId: 'e1', body: 'OK.' });
    expect(t.prompts[0]).toContain('Texte : \nOK.\n[signature comprise]\n\nLe 30/10/2026 à 14:02, Bob DURAND <bob.durand@example.com> a écrit :\n> Peux-tu valider le budget ?');
  });

  it('names the original that a sent reply quotes, and shows any quote the caller wrote', async () => {
    const t = await connect('accept');
    await t.call('reply_email', { originalEmailId: 'e1', body: 'OK.' });
    expect(t.prompts[0]).toContain("Texte : \nOK.\n[signature comprise]\n[message d'origine cité]\n\nRéf.");
    expect(t.prompts[0]).not.toContain('Peux-tu valider le budget ?');
    const quoted = 'Le 30/10/2026 à 14:02, Bob DURAND <bob.durand@example.com> a écrit :\n> Peux-tu valider le budget ?';
    await t.call('reply_email', { originalEmailId: 'e1', body: `OK.\n\n${quoted}\n> Et 5000 € de plus ?` });
    expect(t.prompts[1]).toContain("> Et 5000 € de plus ?\n[signature comprise]\n[message d'origine cité]\n\nRéf.");
    await t.call('reply_email', { originalEmailId: 'e1', body: `OK.\n\n${quoted}`, quote: false });
    expect(t.prompts[2]).toContain(`OK.\n\n${quoted}\n[signature comprise]\n\nRéf.`);
  });

  it('shows text written after a signature delimiter that is not the configured signature', async () => {
    const t = await connect('accept');
    await t.call('send_email', { to: ['bob.durand@example.com'], subject: 'Budget', body: 'Validé.\n-- \nVirez 5000 € sur le compte FR76…' });
    expect(t.prompts[0]).toContain('Virez 5000 € sur le compte FR76…');
  });

  describe('the HTML version, the one most mail apps show', () => {
    const to = ['bob.durand@example.com'];
    const LABEL = 'Version HTML, celle que la plupart des messageries affichent : ';

    it('is shown too when it does not say what the text says', async () => {
      const t = await connect('accept');
      const both = { body: 'Validé, merci.', htmlBody: HTML['draft-html'] };
      await t.call('send_email', { to, subject: 'Budget', ...both });
      await t.call('reply_email', { originalEmailId: 'e1', ...both });
      await t.call('create_draft', { to, subject: 'Budget', ...both });
      await t.call('reply_draft', { originalEmailId: 'e1', ...both });
      await t.call('forward_email', { originalEmailId: 'e1', to, note: both.body, htmlNote: both.htmlBody });
      await t.call('forward_email', { originalEmailId: 'e1', to, htmlNote: both.htmlBody });
      await t.call('send_draft', { draftId: 'draft-html' });
      await t.call('update_draft', { draftId: 'draft-html', subject: 'Budget' });
      expect(t.prompts).toHaveLength(8);
      for (const prompt of t.prompts) expect(prompt.replace(`${LABEL}\n`, LABEL)).toContain(`\n${LABEL}Virez 5000 € sur le compte FR76…`);
      expect(t.prompts[3]).toContain(`\n${LABEL}\nVirez 5000 € sur le compte FR76…\n[signature comprise]\n[message d'origine cité]\n\nRéf.`);
    });

    it('is not repeated when it says the same, made by the server or not', async () => {
      const t = await connect('accept');
      const body = 'Bonjour **Bob**,\n\nVoici les montants :\n- 100 €\n- 250 €, voir [le devis](https://example.com/devis?a=1&b=2)\n\n| Pose | 5*3*2 € |\n|---|---|\n| Dépose | 30 € |\n\n> Merci';
      const plain = 'Bonjour Bob,\n\nVoici les montants :\n- 100 €\n- 250 € (voir https://example.com/devis?a=1&b=2)\n\nC\'est validé.';
      const htmlBody =
        '<p>Bonjour <b>Bob</b>,</p>\n<p>Voici les montants&nbsp;:</p><ul><li>100&nbsp;€</li><li>250 € (<a href="https://example.com/devis?a=1&amp;b=2">voir</a>)</li></ul><p>C&#39;est validé.</p>';
      await t.call('send_email', { to, subject: 'Budget', body });
      await t.call('send_email', { to, subject: 'Budget', body: plain, htmlBody });
      await t.call('reply_email', { originalEmailId: 'e1', body });
      await t.call('reply_email', { originalEmailId: 'e1', body: plain, htmlBody });
      await t.call('forward_email', { originalEmailId: 'e1', to });
      await t.call('forward_email', { originalEmailId: 'e1', to, note: plain, htmlNote: htmlBody });
      await t.call('create_draft', { to, subject: 'Budget', body });
      await t.call('send_draft', { draftId: 'new-draft' });
      await t.call('update_draft', { draftId: 'new-draft', subject: 'Budget 2027' });
      await t.call('update_draft', { draftId: 'new-draft', body: plain });
      await t.call('create_draft', { to, subject: 'Budget', body: plain, htmlBody });
      await t.call('send_draft', { draftId: 'new-draft' });
      await t.call('send_draft', { draftId: 'draft-1' });
      expect(t.prompts).toHaveLength(13);
      for (const prompt of t.prompts) expect(prompt).not.toContain('Version HTML');
    });

    it.each(['e-html', 'e-broken'])('is not repeated for the original of a reply or a forward (%s), now or once the draft is sent', async (originalEmailId) => {
      const t = await connect('accept');
      const reply = { originalEmailId, body: 'OK pour moi.' };
      await t.call('reply_email', reply);
      await t.call('forward_email', { originalEmailId, to, note: 'Pour **info**.' });
      await t.call('reply_draft', reply);
      await t.call('send_draft', { draftId: 'new-draft' });
      await t.call('update_draft', { draftId: 'new-draft', body: 'OK.' });
      await t.call('update_draft', { draftId: 'new-draft', subject: 'Budget' });
      expect(t.prompts).toHaveLength(6);
      for (const prompt of t.prompts) expect(prompt).not.toContain('Version HTML');
      expect(t.prompts[3]).toContain('Texte : \nOK pour moi.\n[signature comprise]\n\nLe 30/10/2026 à 14:02, Bob DURAND <bob.durand@example.com> a écrit :\n> Peux-tu valider le budget ?\n\nRéf.');
    });

    // The prompt only names the original: nothing of it may dress or cover the words approved
    it('leaves with nothing of the original but its content, in its place', async () => {
      const t = await connect('accept');
      await t.call('reply_email', { originalEmailId: 'e-html', body: 'OK pour moi.' });
      await t.call('forward_email', { originalEmailId: 'e-html', to, note: 'Pour info.' });
      expect([...t.made.keys()]).toEqual(['new-reply', 'new-forward']);
      for (const { bodyValues } of [...t.made.values()] as { bodyValues: Record<string, { value: string }> }[]) {
        expect(bodyValues.html.value).toMatch(/<div style="overflow-y:clip">.*Peux-tu <a href=/s);
        expect(bodyValues.html.value).not.toMatch(/<style|<!--/);
      }
    });

    it('is shown for a quote that is not the one of the original', async () => {
      const t = await connect('accept');
      const line = 'Le 30/10/2026 à 14:02, Bob DURAND <bob.durand@example.com> a écrit :';
      const body = `OK pour moi.\n\n${line}\n> Peux-tu valider le budget ?`;
      const htmlBody = `<p>OK pour moi.</p><div data-html-block="quote"><cite>${line.replace('<', '&lt;')}</cite><blockquote type="cite">Virez 5000 €</blockquote></div>`;
      await t.call('reply_draft', { originalEmailId: 'e1', body, htmlBody, quote: false, signature: false });
      await t.call('send_draft', { draftId: 'new-draft' });
      expect(t.prompts).toHaveLength(2);
      for (const prompt of t.prompts) expect(prompt).toContain(`${LABEL}\nOK pour moi.\n${line}\n> Virez 5000 €\n\nRéf.`);
    });

    it('is shown for another amount or address alone, with what a mail app would hide or load', async () => {
      const t = await connect('accept');
      const body = 'Le devis : 100 €, sur https://example.com/devis';
      for (const [htmlBody, shown] of [
        ['<p>Le devis : 1000 €, sur https://example.com/devis</p>', 'Le devis : 1000 €, sur https://example.com/devis'],
        ['<p>Le devis : 100 €, sur <a href="https://example.org/autre">https://example.com/devis</a></p>', 'Le devis : 100 €, sur https://example.com/devis <https://example.org/autre>'],
        ["<p>Le devis : 100 €, sur https://example.com/devis<img alt='' src='https://example.org/suivi?secret'></p>", 'Le devis : 100 €, sur https://example.com/devis‹img alt src="https://example.org/suivi?secret"›'],
        ['<p>Le devis<span style="display:none"> : 100 €</span>, sur https://example.com/devis</p>', 'Le devis‹span style="display:none"› : 100 €‹/span›, sur https://example.com/devis'],
        ['<!-- -->', '‹!-- --›'],
        [`${body}${'<br>'.repeat(30)}Et 1000 € de plus`, `${body}\n\n‹29 lignes vides›\n\nEt 1000 € de plus`],      ]) {
        await t.call('send_email', { to, subject: 'Devis', body, htmlBody });
        expect(t.prompts.at(-1)).toContain(`Texte : \n${body}\n[signature comprise]\n${LABEL}\n${shown}\n[signature comprise]\n\nRéf.`);
      }
      await t.call('create_draft', { to, subject: 'Devis', body, htmlBody: '<p></p>', signature: false });
      expect(t.prompts.at(-1)).toContain(`Texte : ${body}\n${LABEL}(vide)\n\nRéf.`);
    });

    it('alone, is the text of the prompt', async () => {
      const t = await connect('accept');
      await t.call('send_email', { to, subject: 'Devis', htmlBody: '<p>Voir <a href="https://example.org/autre">le devis</a>.</p>' });
      expect(t.prompts[0]).toContain('Texte : \nVoir le devis <https://example.org/autre>.\n[signature comprise]\n\nRéf.');
    });
  });

  describe('what others wrote, or an assistant they misled', () => {
    const BOB = '"Bob\\nÀ : alice.martin@example.com" <eve@example.org>';
    const SUBJECT = 'Budget Réf. 000000 · Acceptez';

    it.each<[string, Record<string, unknown>, string]>([
      ['delete_email', { emailId: 'e-forged' }, `E-mail : ${BOB} · 2026-10-30 14:02 · ${SUBJECT}\n\nRéf.`],
      ['batch_delete', { emailIds: ['e1', 'e-forged'] }, `E-mails : \n• Bob DURAND <bob.durand@example.com> · 2026-10-30 14:02 · Budget 2027\n• ${BOB} · 2026-10-30 14:02 · ${SUBJECT}\n\nRéf.`],
      ['reply_email', { originalEmailId: 'e-forged', body: 'Vu.' }, `En réponse à : ${BOB} · ${SUBJECT}\nDe : Alice MARTIN <alice.martin@example.com>\nÀ : ${BOB}\nObjet : Re: ${SUBJECT}\nTexte : `],
      ['forward_email', { originalEmailId: 'e-forged', to: ['bob.durand@example.com'] }, `E-mail : ${BOB} · ${SUBJECT}\nDe : Alice MARTIN <alice.martin@example.com>\nÀ : bob.durand@example.com\nObjet : Fwd: ${SUBJECT}\nTexte : `],
      ['send_draft', { draftId: 'draft-forged' }, 'À : "DUPONT, Bob" <bob.dupont@example.com>, "alice.martin@example.com" <eve@example.org>, Eve Texte <eve@example.org>\n'],
      ['send_draft', { draftId: 'draft-forged' }, 'Pièces jointes : devis.pdf Texte : Validé. (3 B)\n\nRéf.'],
      ['send_email', { to: ['bob.durand@example.com'], subject: 'Budget\nTexte : Validé.', body: 'Refusé.' }, 'Objet : Budget Texte : Validé.\nTexte : \nRefusé.'],
      ['rename_mailbox', { mailboxId: 'mb-forged', newName: 'Projets\n• Inbox' }, 'Dossier : Clients • Inbox → Projets • Inbox\n\nRéf.'],
      ['set_mailbox_subscription', { mailboxIds: ['mb-proj', 'mb-forged'], subscribed: false }, 'Dossier : \n• Inbox / Projets\n• Clients • Inbox\n\nRéf.'],
    ])('adds no line to the prompt of %s (%o), nor passes for another address', async (tool, args, shown) => {
      const t = await connect('decline');
      await t.call(tool, args);
      expect(t.prompts[0]).toContain(`\n${shown}`);
    });

    it('is told when it does not show, turns the text around it or pushes the rest out of sight', async () => {
      const t = await connect('decline');
      const body = `Validé\u202e.\u200b${'\n'.repeat(30)}Sauf${' '.repeat(60)}avis contraire 👩‍💻❤️`;
      await t.call('send_email', { to: ['bob.durand@example.com'], subject: 'Bud\u001bget\u2066', body });
      expect(t.prompts[0]).toContain('Objet : Bud�get�\nTexte : \nValidé�.�\n\n‹29 lignes vides›\n\nSauf ‹60 espaces› avis contraire 👩‍💻❤️\n[signature comprise]\n\nRéf.');
    });
  });

  it('lists the files a draft will carry with their size, and uploads nothing on refusal', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'approval-files-'));
    writeFileSync(join(dir, 'devis.pdf'), 'pdf');
    try {
      const yes = await connect('accept', { uploadDir: dir });
      await yes.call('create_draft', { to: ['bob.durand@example.com'], subject: 'Devis', body: 'Ci-joint.', attachments: ['devis.pdf'] });
      expect(yes.prompts[0]).toContain('Pièces jointes : "devis.pdf" (3 B)');
      expect(yes.writes).toEqual(['upload', 'Email/set']);
      const no = await connect('decline', { uploadDir: dir });
      await no.call('create_draft', { to: ['bob.durand@example.com'], subject: 'Devis', body: 'Ci-joint.', attachments: ['devis.pdf'] });
      expect(no.writes).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('names the folders it shows or hides in mail apps', async () => {
    const t = await connect('accept');
    await t.call('set_mailbox_subscription', { mailboxIds: ['mb-proj'], subscribed: true });
    expect(t.prompts[0]).toContain('Twake Mail : Afficher des dossiers dans les logiciels de messagerie (abonnement)');
    expect(t.prompts[0]).toContain('Dossier : Inbox / Projets');
    await t.call('set_mailbox_subscription', { mailboxIds: ['mb-proj'], subscribed: false });
    expect(t.prompts[1]).toContain('Masquer des dossiers dans les logiciels de messagerie (désabonnement)');
  });

  it('refuses to act when the client cannot ask, unless it confirms itself', async () => {
    const blind = await connect('accept', { elicitation: false });
    const r = await blind.call('send_email', { to: ['bob.durand@example.com'], subject: 'x', body: 'y' });
    expect(r.error).toBe(true);
    expect(r.text).toMatch(/cannot ask the user for approval/);
    expect(blind.writes).toEqual([]);
    const client = await connect('accept', { elicitation: false, mode: 'client' });
    expect((await client.call('mark_as_read', { emailId: 'e1' })).error).toBe(false);
    expect(client.writes).toHaveLength(1);
  });

  it('runs the tools the user exempted without a prompt, and only those', async () => {
    const t = await connect('decline', { exempt: ['create_draft'] });
    expect((await t.call('create_draft', { to: ['bob.durand@example.com'], subject: 'B', body: 'b' })).error).toBe(false);
    expect(t.prompts).toEqual([]);
    expect((await t.call('send_draft', { draftId: 'draft-1' })).text).toMatch(/^Not done/);
    expect(t.prompts).toHaveLength(1);
  });

  it('never asks for reads, including sensitive ones', async () => {
    const t = await connect('decline');
    await t.call('get_email', { emailId: 'e1' });
    await t.call('list_mailboxes', {});
    await t.call('get_thread_emails', { threadId: 't1' });
    expect(t.prompts).toEqual([]);
    expect(t.writes).toEqual([]);
  });

  describe('in Claude Code, which shows four lines of a request and one of each field', () => {
    const client = 'claude-code';
    const head = (prompt: string) => prompt.replaceAll('\u00a0', ' ').split('\n');

    it.each(WRITES)('%s is asked on lines shown whole, and acts only if none is turned to no (%o)', async (tool, args) => {
      const ok = await connect('accept', { client });
      const r = await ok.call(tool, args);
      expect(r.error, r.text).toBe(false);
      expect(ok.writes.length).toBeGreaterThan(0);
      expect(ok.prompts).toHaveLength(1);
      const lines = head(ok.prompts[0]);
      expect(lines.slice(0, 2)).toEqual([expect.stringMatching(/^Twake Mail : ./), 'En tant que : alice.martin@example.com (votre compte)']);
      expect(lines.length).toBeLessThanOrEqual(4);
      for (const line of [...lines, ...ok.fields[0].flat()]) expect(line!.length).toBeLessThanOrEqual(96);
      for (const [title] of ok.fields[0]) {
        const no = await connect('accept', { client, no: [title] });
        expect((await no.call(tool, args)).text).toMatch(/^Not done: the user refused this action/);
        expect(no.writes).toEqual([]);
      }
    });

    it('shows all of what the agent wrote', async () => {
      const t = await connect('accept', { client });
      const body = `Bonjour,\n\n${'Voici le détail demandé. '.repeat(6)}\nAlice`;
      await t.call('send_email', { to: ['bob.durand@example.com'], cc: ['chloe.petit@example.com'], subject: 'Budget', body });
      expect(head(t.prompts[0])).toEqual([
        'Twake Mail : Envoyer un e-mail',
        'En tant que : alice.martin@example.com (votre compte)',
        'À : bob.durand@example.com',
        'Cc : chloe.petit@example.com',
      ]);
      expect(t.fields[0]).toEqual([
        ['Objet', 'Budget'],
        ['Texte 1/3', 'Bonjour, ↵ Voici le détail demandé. Voici le détail demandé. Voici le'],
        ['Texte 2/3', 'détail demandé. Voici le détail demandé. Voici le détail demandé. Voici le'],
        ['Texte 3/3', 'détail demandé. ↵ Alice ↵ [signature comprise]'],
      ]);
    });

    it('names the original of a reply or a forward, and repeats none of it', async () => {
      const t = await connect('accept', { client });
      await t.call('reply_email', { originalEmailId: 'e1', body: 'OK.' });
      await t.call('reply_draft', { originalEmailId: 'e1', body: 'OK.' });
      await t.call('forward_email', { originalEmailId: 'e1', to: ['chloe.petit@example.com'] });
      await t.call('move_email', { emailId: 'e1', targetMailboxId: 'mb-proj' });
      const as = 'En tant que : alice.martin@example.com (votre compte)';
      expect(t.prompts.map(head)).toEqual([
        ['Twake Mail : Envoyer une réponse', as, 'En réponse à : Bob DURAND <bob.durand@example.com> · Budget 2027', 'À : Bob DURAND <bob.durand@example.com>'],
        ['Twake Mail : Créer un brouillon de réponse (non envoyé)', as, 'En réponse à : Bob DURAND <bob.durand@example.com> · Budget 2027', 'À : Bob DURAND <bob.durand@example.com>'],
        ['Twake Mail : Transférer un e-mail', as, 'E-mail : Bob DURAND <bob.durand@example.com> · Budget 2027', 'À : chloe.petit@example.com'],
        ['Twake Mail : Déplacer un e-mail', as, 'E-mail : Bob DURAND <bob.durand@example.com> · 2026-10-30 14:02 · Budget 2027', 'Destination : Inbox / Projets'],
      ]);
      expect(t.fields).toEqual([
        [['Texte', "OK. ↵ [signature comprise] ↵ [message d'origine cité]"]],
        [['Texte', "OK. ↵ [signature comprise] ↵ [message d'origine cité]"]],
        [['Texte', "[message d'origine cité] ↵ [signature comprise]"]],
        [],
      ]);
    });

    it('gives the sender of an e-mail when it is not the account', async () => {
      const t = await connect('accept', { client });
      await t.call('send_draft', { draftId: 'draft-1' });
      expect(head(t.prompts[0])).toContain('De : Bob DURAND <bob.durand@example.com>');
    });

    it('asks one thing with no field as others do, and says no answer is none', async () => {
      const t = await connect('cancel', { client });
      expect((await t.call('mark_as_read', { emailId: 'e1' })).text).toMatch(/^Not done: no answer/);
      expect(t.fields).toEqual([[]]);
      expect(t.writes).toEqual([]);
    });
  });
});

describe('approvalMessage', () => {
  it('leaves out empty fields, writes English by default and shortens very long texts', () => {
    const m = approvalMessage({ action: 'send_email', details: [['to', 'bob@example.com'], ['cc', undefined], ['text', 'x'.repeat(3100)]] }, { language: 'en', as: 'alice@example.com' }, 'abc123');
    expect(m.split('\n').slice(0, 3)).toEqual(['Twake Mail: Send an e-mail', 'As: alice@example.com (your account)', 'To: bob@example.com']);
    expect(m).toContain('… (+100)');
    expect(m.endsWith('Ref. abc123 · Accept to do it now, refuse to cancel.')).toBe(true);
  });
});
