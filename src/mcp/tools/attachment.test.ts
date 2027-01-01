/**
 * Tests for attachment MCP tools - get_attachments, get_attachment_files, download_attachment.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'fs';
import { tmpdir } from 'os';
import { basename, join } from 'path';
import { registerAttachmentTools, isInlineAttachment } from './attachment.js';
import { setApprover } from '../approval.js';
import { fakeJmap, httpError, type FakeJmap } from '../../jmap/__tests__/fake-jmap.js';
import type { Logger } from '../../config/logger.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

// Mock types
type ToolHandler = (args: Record<string, unknown>) => Promise<{
  content: Array<{ type: string; text: string; resource?: { uri: string; mimeType: string; blob: string } }>;
  isError?: boolean;
}>;

describe('isInlineAttachment', () => {
  it('returns true when has cid and disposition is null', () => {
    expect(isInlineAttachment({ cid: 'img123', disposition: null })).toBe(true);
  });

  it('returns true when has cid and disposition is undefined', () => {
    expect(isInlineAttachment({ cid: 'img123' })).toBe(true);
  });

  it('returns true when has cid and disposition is inline', () => {
    expect(isInlineAttachment({ cid: 'img123', disposition: 'inline' })).toBe(true);
  });

  it('returns false when has cid but disposition is attachment', () => {
    expect(isInlineAttachment({ cid: 'img123', disposition: 'attachment' })).toBe(false);
  });

  it('returns false when no cid (even if disposition is inline)', () => {
    expect(isInlineAttachment({ disposition: 'inline' })).toBe(false);
  });

  it('returns false when no cid and disposition is attachment', () => {
    expect(isInlineAttachment({ disposition: 'attachment' })).toBe(false);
  });

  it('returns false when both cid and disposition are undefined', () => {
    expect(isInlineAttachment({})).toBe(false);
  });

  it('returns false when cid is empty string', () => {
    expect(isInlineAttachment({ cid: '', disposition: 'inline' })).toBe(false);
  });
});

describe('registerAttachmentTools', () => {
  let mockServer: McpServer;
  let jmap: FakeJmap;
  let mockLogger: Logger;
  let registeredTools: Map<string, ToolHandler>;

  beforeEach(async () => {
    registeredTools = new Map();

    // Mock MCP server
    mockServer = {
      registerTool: vi.fn((name: string, _options: unknown, handler: ToolHandler) => {
        registeredTools.set(name, handler);
      }),
    } as unknown as McpServer;

    // Fake JMAP server
    jmap = await fakeJmap();

    // Mock logger (silent)
    mockLogger = {
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    } as unknown as Logger;

    // Register all tools
    setApprover(mockServer, { mode: 'client', language: 'en', timeoutMs: 1000 });
    registerAttachmentTools(mockServer, jmap.client, mockLogger);
  });

  describe('get_attachments', () => {
    it('returns multiple attachments with mixed inline/regular types', async () => {
      jmap.request.mockResolvedValue({
        methodResponses: [
          [
            'Email/get',
            {
              accountId: 'account-1',
              list: [
                {
                  id: 'email-1',
                  attachments: [
                    {
                      blobId: 'blob-1',
                      name: 'document.pdf',
                      type: 'application/pdf',
                      size: 102400,
                      disposition: 'attachment',
                      cid: null,
                    },
                    {
                      blobId: 'blob-2',
                      name: 'logo.png',
                      type: 'image/png',
                      size: 5120,
                      disposition: 'inline',
                      cid: 'logo123',
                    },
                    {
                      blobId: 'blob-3',
                      name: 'photo.jpg',
                      type: 'image/jpeg',
                      size: 25600,
                      disposition: null,
                      cid: null,
                    },
                  ],
                },
              ],
            },
            'getAttachments',
          ],
        ],
      });

      const handler = registeredTools.get('get_attachments')!;
      const result = await handler({ emailId: 'email-1' });

      expect(result.isError).toBeUndefined();
      const parsed = JSON.parse(result.content[0].text);
      expect(parsed.emailId).toBe('email-1');
      expect(parsed.total).toBe(3);
      expect(parsed.filtered).toBe(3);
      expect(parsed.attachments).toHaveLength(3);

      // Check isInline detection
      expect(parsed.attachments[0].isInline).toBe(false); // PDF with disposition=attachment
      expect(parsed.attachments[1].isInline).toBe(true); // PNG with cid and disposition=inline
      expect(parsed.attachments[2].isInline).toBe(false); // JPG with no cid
    });

    it('returns empty array when email has no attachments', async () => {
      jmap.request.mockResolvedValue({
        methodResponses: [
          [
            'Email/get',
            {
              accountId: 'account-1',
              list: [{ id: 'email-1', attachments: [] }],
            },
            'getAttachments',
          ],
        ],
      });

      const handler = registeredTools.get('get_attachments')!;
      const result = await handler({ emailId: 'email-1' });

      expect(result.isError).toBeUndefined();
      const parsed = JSON.parse(result.content[0].text);
      expect(parsed.attachments).toEqual([]);
      expect(parsed.total).toBe(0);
      expect(parsed.filtered).toBe(0);
    });

    it('returns empty array when attachments property is undefined', async () => {
      jmap.request.mockResolvedValue({
        methodResponses: [
          [
            'Email/get',
            {
              accountId: 'account-1',
              list: [{ id: 'email-1' }], // No attachments property
            },
            'getAttachments',
          ],
        ],
      });

      const handler = registeredTools.get('get_attachments')!;
      const result = await handler({ emailId: 'email-1' });

      expect(result.isError).toBeUndefined();
      const parsed = JSON.parse(result.content[0].text);
      expect(parsed.attachments).toEqual([]);
      expect(parsed.total).toBe(0);
    });

    it('returns error when email is not found', async () => {
      jmap.request.mockResolvedValue({
        methodResponses: [
          [
            'Email/get',
            {
              accountId: 'account-1',
              list: [],
              notFound: ['email-999'],
            },
            'getAttachments',
          ],
        ],
      });

      const handler = registeredTools.get('get_attachments')!;
      const result = await handler({ emailId: 'email-999' });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toBe('Email not found: email-999');
    });

    it('returns error on JMAP method error', async () => {
      jmap.request.mockResolvedValue({
        methodResponses: [['error', { type: 'serverError', description: 'Internal error' }, 'getAttachments']],
      });

      const handler = registeredTools.get('get_attachments')!;
      const result = await handler({ emailId: 'email-1' });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Failed to retrieve attachments');
      expect(result.content[0].text).toContain('Internal error');
    });
  });

  describe('excludeInline filter', () => {
    beforeEach(() => {
      jmap.request.mockResolvedValue({
        methodResponses: [
          [
            'Email/get',
            {
              accountId: 'account-1',
              list: [
                {
                  id: 'email-1',
                  attachments: [
                    {
                      blobId: 'blob-1',
                      name: 'document.pdf',
                      type: 'application/pdf',
                      size: 102400,
                      disposition: 'attachment',
                      cid: null,
                    },
                    {
                      blobId: 'blob-2',
                      name: 'inline-image.png',
                      type: 'image/png',
                      size: 5120,
                      disposition: 'inline',
                      cid: 'img123',
                    },
                  ],
                },
              ],
            },
            'getAttachments',
          ],
        ],
      });
    });

    it('excludes inline attachments when excludeInline is true', async () => {
      const handler = registeredTools.get('get_attachments')!;
      const result = await handler({ emailId: 'email-1', excludeInline: true });

      const parsed = JSON.parse(result.content[0].text);
      expect(parsed.total).toBe(2);
      expect(parsed.filtered).toBe(1);
      expect(parsed.attachments).toHaveLength(1);
      expect(parsed.attachments[0].name).toBe('document.pdf');
    });

    it('includes all attachments when excludeInline is false', async () => {
      const handler = registeredTools.get('get_attachments')!;
      const result = await handler({ emailId: 'email-1', excludeInline: false });

      const parsed = JSON.parse(result.content[0].text);
      expect(parsed.total).toBe(2);
      expect(parsed.filtered).toBe(2);
      expect(parsed.attachments).toHaveLength(2);
    });
  });

  describe('mimeTypeFilter', () => {
    beforeEach(() => {
      jmap.request.mockResolvedValue({
        methodResponses: [
          [
            'Email/get',
            {
              accountId: 'account-1',
              list: [
                {
                  id: 'email-1',
                  attachments: [
                    { blobId: 'blob-1', name: 'doc.pdf', type: 'application/pdf', size: 1000 },
                    { blobId: 'blob-2', name: 'photo.jpg', type: 'image/jpeg', size: 2000 },
                    { blobId: 'blob-3', name: 'logo.png', type: 'image/png', size: 3000 },
                    { blobId: 'blob-4', name: 'data.xlsx', type: 'application/vnd.ms-excel', size: 4000 },
                  ],
                },
              ],
            },
            'getAttachments',
          ],
        ],
      });
    });

    it('filters by MIME type prefix (image/)', async () => {
      const handler = registeredTools.get('get_attachments')!;
      const result = await handler({ emailId: 'email-1', mimeTypeFilter: 'image/' });

      const parsed = JSON.parse(result.content[0].text);
      expect(parsed.total).toBe(4);
      expect(parsed.filtered).toBe(2);
      expect(parsed.attachments.map((a: { name: string }) => a.name)).toEqual(['photo.jpg', 'logo.png']);
    });

    it('filters by exact MIME type (application/pdf)', async () => {
      const handler = registeredTools.get('get_attachments')!;
      const result = await handler({ emailId: 'email-1', mimeTypeFilter: 'application/pdf' });

      const parsed = JSON.parse(result.content[0].text);
      expect(parsed.total).toBe(4);
      expect(parsed.filtered).toBe(1);
      expect(parsed.attachments[0].name).toBe('doc.pdf');
    });

    it('returns all attachments when no filter provided', async () => {
      const handler = registeredTools.get('get_attachments')!;
      const result = await handler({ emailId: 'email-1' });

      const parsed = JSON.parse(result.content[0].text);
      expect(parsed.total).toBe(4);
      expect(parsed.filtered).toBe(4);
    });
  });

  describe('combined filters', () => {
    it('applies both excludeInline and mimeTypeFilter together', async () => {
      jmap.request.mockResolvedValue({
        methodResponses: [
          [
            'Email/get',
            {
              accountId: 'account-1',
              list: [
                {
                  id: 'email-1',
                  attachments: [
                    { blobId: 'blob-1', name: 'doc.pdf', type: 'application/pdf', size: 1000 },
                    { blobId: 'blob-2', name: 'inline-logo.png', type: 'image/png', size: 2000, cid: 'logo', disposition: 'inline' },
                    { blobId: 'blob-3', name: 'attached-photo.jpg', type: 'image/jpeg', size: 3000 },
                  ],
                },
              ],
            },
            'getAttachments',
          ],
        ],
      });

      const handler = registeredTools.get('get_attachments')!;
      const result = await handler({ emailId: 'email-1', excludeInline: true, mimeTypeFilter: 'image/' });

      const parsed = JSON.parse(result.content[0].text);
      expect(parsed.total).toBe(3);
      expect(parsed.filtered).toBe(1); // Only non-inline image
      expect(parsed.attachments[0].name).toBe('attached-photo.jpg');
    });
  });

  describe('get_attachment_files', () => {
    const MIB = 1024 * 1024;
    const bytes = (text: string) => new TextEncoder().encode(text);
    const base64 = (text: string) => Buffer.from(text).toString('base64');
    /** What the mail server holds, by blobId */
    let blobs: Record<string, Uint8Array<ArrayBuffer>>;

    /** An attachment as the mail server lists it, which holds `text` */
    const attached = (blobId: string, name: string | null, text = blobId, rest: Record<string, unknown> = {}) => {
      blobs[encodeURIComponent(blobId)] = bytes(text);
      return { blobId, name, type: 'application/pdf', size: bytes(text).length, disposition: 'attachment', cid: null, ...rest };
    };
    const mailHolds = (...attachments: Array<Record<string, unknown>>) =>
      jmap.request.mockResolvedValue({
        methodResponses: [['Email/get', { accountId: 'account-1', list: [{ id: 'email-1', attachments }] }, 'c0']],
      });
    const blobOf = (url: string) => url.split('/')[5];
    /** The blobId of each file downloaded, in order */
    const downloaded = () => jmap.download.mock.calls.map(([url]) => blobOf(url));

    const getFiles = async (args: Record<string, unknown> = {}) => {
      const result = await registeredTools.get('get_attachment_files')!({ emailId: 'email-1', ...args });
      const [list, ...files] = result.content;
      return { result, text: list.text, files: files.map((file) => file.resource!) };
    };

    beforeEach(() => {
      blobs = {};
      jmap.download.mockImplementation((url) => blobs[blobOf(url)] ?? httpError(500, 'Server Error'));
    });

    it('gives each file whole, after a list that names them without their bytes', async () => {
      mailHolds(attached('b1', 'CV.pdf', '%PDF-1.7 Jane DOE'), attached('b2', 'notes.txt', 'Budget 2027', { type: 'text/plain' }));

      const { result, text, files } = await getFiles();

      expect(JSON.parse(text)).toEqual({
        emailId: 'email-1',
        files: [
          { blobId: 'b1', name: 'CV.pdf', type: 'application/pdf', size: 17 },
          { blobId: 'b2', name: 'notes.txt', type: 'text/plain', size: 11 },
        ],
        leftOut: [],
      });
      expect(result.content.slice(1)).toEqual([
        { type: 'resource', resource: { uri: 'twake-mail://attachments/b1/CV.pdf', mimeType: 'application/pdf', blob: base64('%PDF-1.7 Jane DOE') } },
        { type: 'resource', resource: { uri: 'twake-mail://attachments/b2/notes.txt', mimeType: 'text/plain', blob: base64('Budget 2027') } },
      ]);
      expect(result.isError).toBeFalsy();
      expect(result).not.toHaveProperty('structuredContent');
      for (const { blob } of files) expect(text).not.toContain(blob);
    });

    it('gives only the files asked for', async () => {
      mailHolds(attached('b1', 'CV.pdf'), attached('b2', 'letter.pdf'), attached('b3', 'photo.pdf'));

      const { text } = await getFiles({ blobIds: ['b3', 'b1'] });

      expect(JSON.parse(text).files.map((file: { name: string }) => file.name)).toEqual(['CV.pdf', 'photo.pdf']);
      expect(JSON.parse(text).leftOut).toEqual([]);
      expect(downloaded()).toEqual(['b1', 'b3']);
    });

    it('takes an empty list of files as none given', async () => {
      mailHolds(attached('b1', 'CV.pdf'));

      expect((await getFiles({ blobIds: [] })).files).toHaveLength(1);
    });

    it('refuses a file that is not in this email, and downloads nothing', async () => {
      mailHolds(attached('b1', 'CV.pdf'));

      const { result, text } = await getFiles({ blobIds: ['b1', 'other'] });

      expect(result.isError).toBe(true);
      expect(result.content).toHaveLength(1);
      expect(text).toBe('Not attached to this email: other. Its attachments: b1 (CV.pdf).');
      expect(jmap.download).not.toHaveBeenCalled();
    });

    it('leaves out an image shown in the text, unless it is asked for', async () => {
      mailHolds(attached('b1', 'CV.pdf'), attached('b2', 'logo.png', 'logo', { type: 'image/png', disposition: 'inline', cid: 'logo@example.com' }));

      const { text, files } = await getFiles();

      expect(files.map(({ uri }) => uri)).toEqual(['twake-mail://attachments/b1/CV.pdf']);
      expect(JSON.parse(text).leftOut).toEqual([
        { blobId: 'b2', name: 'logo.png', type: 'image/png', size: 4, reason: 'an image shown in the text of the email: give its blobId to get it' },
      ]);
      expect((await getFiles({ blobIds: ['b2'] })).files.map(({ uri }) => uri)).toEqual(['twake-mail://attachments/b2/logo.png']);
    });

    it('gives a document that the mail app of the sender put in the text', async () => {
      mailHolds(attached('b1', 'CV.pdf', 'CV', { disposition: 'inline', cid: 'cv@example.com' }));

      expect((await getFiles()).files).toHaveLength(1);
    });

    it.each([
      ['CV été #1 (100 %).pdf', 'CV été #1 (100 %).pdf'],
      ['../../etc/passwd', 'passwd'],
      ['a\nb.pdf', 'a_b.pdf'],
      // half of a character, which no address can hold
      ['a\ud800b.pdf', 'a_b.pdf'],
      ['..', 'attachment'],
      [null, 'attachment'],
    ])('names a file %j after the email: %j, the last part of its address', async (name, expected) => {
      mailHolds(attached('a/b', name));

      const { text, files } = await getFiles();

      expect(JSON.parse(text).files[0].name).toBe(expected);
      const address = files[0].uri.replace('twake-mail://attachments/', '');
      expect(address.split('/').map(decodeURIComponent)).toEqual(['a/b', expected]);
      expect(address).not.toMatch(/[\s#?]/);
    });

    it('leaves out a file over 5 MiB without downloading it, and gives the others', async () => {
      mailHolds(attached('b1', 'plans.pdf', 'b1', { size: 5 * MIB + 1 }), attached('b2', 'CV.pdf'));

      const { result, text } = await getFiles();

      expect(JSON.parse(text)).toMatchObject({
        files: [{ name: 'CV.pdf' }],
        leftOut: [{ name: 'plans.pdf', size: 5 * MIB + 1, reason: 'larger than 5 MiB, the most this tool gives' }],
      });
      expect(result.isError).toBeFalsy();
      expect(downloaded()).toEqual(['b2']);
    });

    it('gives 5 MiB of files at most in one answer, and says to ask again for the rest', async () => {
      const half = 'x'.repeat(2.5 * MIB);
      mailHolds(attached('b1', 'b1.pdf', half), attached('b2', 'b2.pdf', half), attached('b3', 'b3.pdf', half), attached('b4', 'b4.pdf', ''));

      const { text, files } = await getFiles();

      expect(JSON.parse(text).files.map((file: { blobId: string }) => file.blobId)).toEqual(['b1', 'b2', 'b4']);
      expect(JSON.parse(text).leftOut).toMatchObject([
        { blobId: 'b3', reason: 'no room left in this answer, of 5 MiB at most: ask for it in another call, with its blobId' },
      ]);
      expect(files.reduce((total, { blob }) => total + Buffer.byteLength(blob, 'base64'), 0)).toBe(5 * MIB);
      expect((await getFiles({ blobIds: ['b3'] })).files).toHaveLength(1);
    });

    it('goes by the size a file has, not only by the one announced', async () => {
      mailHolds(attached('b1', 'plans.pdf', 'x'.repeat(5 * MIB + 1), { size: 10 }), attached('b2', 'CV.pdf', 'CV', { size: 10 }));

      const { text, files } = await getFiles();

      expect(files).toHaveLength(1);
      expect(JSON.parse(text)).toMatchObject({
        files: [{ name: 'CV.pdf', size: 2 }],
        leftOut: [{ name: 'plans.pdf', size: 5 * MIB + 1, reason: 'larger than 5 MiB, the most this tool gives' }],
      });
    });

    it('gives the others when a file cannot be downloaded', async () => {
      mailHolds(attached('b1', 'CV.pdf'), attached('b2', 'letter.pdf'));
      delete blobs.b1;

      const { result, text } = await getFiles();

      expect(JSON.parse(text)).toMatchObject({
        files: [{ name: 'letter.pdf' }],
        leftOut: [{ name: 'CV.pdf', reason: 'could not be downloaded: HTTP 500: Server Error' }],
      });
      expect(result.isError).toBeFalsy();
    });

    it('fails when no file could be downloaded, and still says why', async () => {
      mailHolds(attached('b1', 'CV.pdf'));
      delete blobs.b1;

      const { result, text } = await getFiles();

      expect(result.isError).toBe(true);
      expect(JSON.parse(text).leftOut).toMatchObject([{ name: 'CV.pdf', reason: 'could not be downloaded: HTTP 500: Server Error' }]);
    });

    it('answers before the client stops waiting, with the files it has', async () => {
      const clock = new AbortController();
      const timeout = AbortSignal.timeout.bind(AbortSignal);
      const spy = vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => (ms === 45_000 ? clock.signal : timeout(ms)));
      mailHolds(attached('b1', 'b1.pdf'), attached('b2', 'b2.pdf'), attached('b3', 'b3.pdf'));
      jmap.download.mockImplementation((url) => {
        if (blobOf(url) !== 'b2') return blobs[blobOf(url)];
        clock.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
        throw clock.signal.reason;
      });

      const { result, text } = await getFiles();
      spy.mockRestore();

      const reason = 'no time left in this call: ask for it in another one, with its blobId';
      expect(JSON.parse(text)).toMatchObject({ files: [{ blobId: 'b1' }], leftOut: [{ blobId: 'b2', reason }, { blobId: 'b3', reason }] });
      expect(result.isError).toBeFalsy();
      expect(downloaded()).toEqual(['b1', 'b2']);
    });

    it('says that an email holds no file', async () => {
      mailHolds();

      const { result, text } = await getFiles();

      expect(result.isError).toBeFalsy();
      expect(JSON.parse(text)).toEqual({ emailId: 'email-1', files: [], leftOut: [] });
    });

    it('says that there is no such email', async () => {
      jmap.request.mockResolvedValue({ methodResponses: [['Email/get', { list: [], notFound: ['email-1'] }, 'c0']] });

      const { result, text } = await getFiles();

      expect(result.isError).toBe(true);
      expect(text).toBe('Email not found: email-1');
    });

    it('says what the mail server refused', async () => {
      jmap.request.mockResolvedValue({ methodResponses: [['error', { type: 'serverFail', description: 'Try later' }, 'c0']] });

      const { result, text } = await getFiles();

      expect(result.isError).toBe(true);
      expect(text).toBe('Failed to retrieve attachments: Try later');
    });

    it('declares that it only reads, and writes nothing to the disk', async () => {
      const calls = vi.mocked(mockServer.registerTool).mock.calls as unknown as Array<[string, { annotations: Record<string, boolean> }]>;
      const previousHome = process.env.HOME;
      const home = mkdtempSync(join(tmpdir(), 'attachment-files-'));
      process.env.HOME = home;
      mailHolds(attached('b1', 'CV.pdf', 'x'.repeat(MIB)));

      const { files } = await getFiles();
      process.env.HOME = previousHome;
      const written = readdirSync(home);
      rmSync(home, { recursive: true, force: true });

      expect(calls.find(([name]) => name === 'get_attachment_files')![1].annotations.readOnlyHint).toBe(true);
      expect(files).toHaveLength(1);
      expect(written).toEqual([]);
    });
  });

  describe('download_attachment', () => {
    const previousHome = process.env.HOME;
    const size = 800 * 1024;
    let home: string;

    const download = async (args: Record<string, unknown>) =>
      registeredTools.get('download_attachment')!({ blobId: 'blob-1', ...args });
    const savedTo = async (args: Record<string, unknown>): Promise<string> =>
      JSON.parse((await download(args)).content[0].text).savedTo;

    beforeEach(() => {
      home = mkdtempSync(join(tmpdir(), 'attachment-test-'));
      process.env.HOME = home;
      jmap.download.mockImplementation(async () => new ArrayBuffer(size));
    });

    afterEach(() => {
      process.env.HOME = previousHome;
      rmSync(home, { recursive: true, force: true });
    });

    it('returns a small blob inline', async () => {
      jmap.download.mockResolvedValue(new TextEncoder().encode('hello').buffer as ArrayBuffer);

      const result = await download({});

      expect(jmap.download).toHaveBeenCalledWith('https://jmap.example.com/download/account-1/blob-1/attachment?type=application%2Foctet-stream');
      expect(JSON.parse(result.content[0].text).data).toBe(Buffer.from('hello').toString('base64'));
      expect(existsSync(join(home, 'Downloads'))).toBe(false);
    });

    it('keeps a small attachment on disk when asked to save it', async () => {
      jmap.download.mockResolvedValue(new TextEncoder().encode('hello').buffer as ArrayBuffer);

      const saved = await savedTo({ name: 'note.txt', save: true });

      expect(saved).toBe(join(home, 'Downloads', 'note.txt'));
      expect(readFileSync(saved, 'utf8')).toBe('hello');
    });

    it('saves into the download folder it is given, ~ meaning the home folder', async () => {
      registerAttachmentTools(mockServer, jmap.client, mockLogger, { downloadDir: '~/Twake' });

      expect(await savedTo({ name: 'a.bin' })).toBe(join(home, 'Twake', 'a.bin'));
      expect(existsSync(join(home, 'Downloads'))).toBe(false);
    });

    it('keeps the file in ~/Downloads whatever the name', async () => {
      expect(await savedTo({ name: '../outside/file.bin' })).toBe(join(home, 'Downloads', 'file.bin'));
      expect(existsSync(join(home, 'outside'))).toBe(false);
    });

    it('ignores an absolute name', async () => {
      expect(await savedTo({ name: join(home, 'outside.bin') })).toBe(join(home, 'Downloads', 'outside.bin'));
      expect(existsSync(join(home, 'outside.bin'))).toBe(false);
    });

    it('ignores a path given by the caller', async () => {
      const target = join(home, 'target.bin');

      expect(await savedTo({ name: 'a.bin', saveToPath: target })).toBe(join(home, 'Downloads', 'a.bin'));
      expect(existsSync(target)).toBe(false);
    });

    it('does not overwrite an existing file', async () => {
      const first = await savedTo({ name: 'a.pdf' });
      writeFileSync(first, 'mine');

      const second = await savedTo({ name: 'a.pdf' });

      expect(readFileSync(first, 'utf8')).toBe('mine');
      expect(basename(second)).toMatch(/^a-.+\.pdf$/);
      expect(statSync(second).size).toBe(size);
    });

    it('does not write through a symbolic link', async () => {
      const target = join(home, 'target');
      writeFileSync(target, 'mine');
      await savedTo({ name: 'first.bin' });
      symlinkSync(target, join(home, 'Downloads', 'link'));

      await savedTo({ name: 'link' });

      expect(readFileSync(target, 'utf8')).toBe('mine');
    });

    it('writes private files', async () => {
      const first = await savedTo({ name: 'a.bin' });
      const second = await savedTo({ name: 'a.bin' });

      expect(statSync(first).mode & 0o777).toBe(0o600);
      expect(statSync(second).mode & 0o777).toBe(0o600);
    });

    it.each([
      ['a\nb.txt', 'a_b.txt'],
      [`a${String.fromCodePoint(0x202e)}b.txt`, 'a_b.txt'],
    ])('replaces control and direction characters in %j', async (name, expected) => {
      expect(await savedTo({ name })).toBe(join(home, 'Downloads', expected));
    });

    it.each([
      `a${String.fromCodePoint(0x200c)}b.txt`,
      `a${String.fromCodePoint(0x200d)}b.txt`,
    ])('keeps the joiner in %j', async (name) => {
      expect(await savedTo({ name })).toBe(join(home, 'Downloads', name));
    });

    it('falls back on a default for an empty name', async () => {
      expect(await savedTo({ name: '' })).toBe(join(home, 'Downloads', 'attachment'));
    });

    it.each([' ', '.', '..', '../..', '/', 'a/..'])('refuses the name %j', async (name) => {
      const result = await download({ name });

      expect(result.isError).toBe(true);
      expect(jmap.download).not.toHaveBeenCalled();
    });

    it('declares that it writes', () => {
      const calls = vi.mocked(mockServer.registerTool).mock.calls as unknown as Array<
        [string, { annotations: Record<string, boolean>; inputSchema: object }]
      >;
      const config = calls.find(([name]) => name === 'download_attachment')![1];

      expect(config.annotations.readOnlyHint).toBe(false);
      expect(config.annotations.destructiveHint).toBe(false);
      expect(config.inputSchema).not.toHaveProperty('saveToPath');
    });
  });

  describe('tool registration', () => {
    it('registers the attachment tools', () => {
      expect([...registeredTools.keys()]).toEqual(['get_attachments', 'get_attachment_files', 'download_attachment']);
    });
  });
});
