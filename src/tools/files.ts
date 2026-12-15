import { z } from 'zod';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { courseIdField, defineTool, fail, json, type Ctx } from './kit.js';
import type { RawModule } from './courses.js';
import { extractOfficeText } from '../util/office.js';

const TEXT_EXT = new Set([
  '.txt',
  '.md',
  '.csv',
  '.json',
  '.xml',
  '.html',
  '.htm',
  '.css',
  '.js',
  '.ts',
  '.java',
  '.py',
  '.sql',
  '.sh',
  '.yml',
  '.yaml',
  '.php',
  '.c',
  '.cpp',
  '.h',
  '.cs',
  '.log',
  '.ini',
]);
const MAX_TEXT = 40_000;

export const safeName = (n: string) =>
  n
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
    .replace(/^\.+/, '_')
    .slice(0, 180) || 'file';

async function uniquePath(dir: string, name: string): Promise<string> {
  const ext = path.extname(name);
  const base = path.basename(name, ext);
  for (let i = 0; i < 1000; i++) {
    const p = path.join(dir, i === 0 ? name : `${base} (${i})${ext}`);
    try {
      await fs.access(p);
    } catch {
      return p;
    }
  }
  throw new Error('Could not find a free file name');
}

async function extractText(data: Buffer, name: string, mime: string): Promise<string | null> {
  const ext = path.extname(name).toLowerCase();
  if (mime.includes('pdf') || ext === '.pdf') {
    const { extractText: pdfText, getDocumentProxy } = await import('unpdf');
    const pdf = await getDocumentProxy(new Uint8Array(data));
    const { text } = await pdfText(pdf, { mergePages: true });
    return text;
  }
  const office = extractOfficeText(data, name);
  if (office !== null) return office;
  if (
    mime.startsWith('text/') ||
    TEXT_EXT.has(ext) ||
    mime.includes('json') ||
    mime.includes('xml')
  )
    return data.toString('utf8');
  return null;
}

export async function fetchAndDescribe(
  c: Ctx,
  fileurl: string,
  nameHint?: string,
  save = c.cfg.allowLocalFiles,
): Promise<CallToolResult> {
  const { data, contentType } = await c.client.download(fileurl);
  const rawName =
    nameHint ?? decodeURIComponent(new URL(fileurl).pathname.split('/').pop() ?? 'file');
  const name = safeName(rawName);
  const mime = contentType.split(';')[0]?.trim() ?? 'application/octet-stream';
  const content: CallToolResult['content'] = [];
  const meta: Record<string, unknown> = { name, mime, bytes: data.length };
  if (save && c.cfg.allowLocalFiles) {
    await fs.mkdir(c.cfg.downloadDir, { recursive: true });
    const p = await uniquePath(c.cfg.downloadDir, name);
    await fs.writeFile(p, data);
    meta.savedTo = p;
  }
  let extracted: string | null = null;
  try {
    extracted = await extractText(data, name, mime);
  } catch (e) {
    meta.extractionError = (e as Error).message;
  }
  content.push({ type: 'text', text: JSON.stringify(meta, null, 2) });
  const textless = extracted !== null && extracted.trim().length < 20 && mime.includes('pdf');
  if (extracted !== null && !textless) {
    const t = extracted.trim();
    content.push({
      type: 'text',
      text:
        t.length > MAX_TEXT ? `${t.slice(0, MAX_TEXT)}\n…[truncated, ${t.length} chars total]` : t,
    });
  } else if (textless) {
    // Scanned / image-only PDF: no text layer, so hand the PDF itself to the model.
    if (data.length <= c.cfg.maxInlineBytes)
      content.push({
        type: 'resource',
        resource: {
          uri: `aules://file/${encodeURIComponent(name)}`,
          mimeType: 'application/pdf',
          blob: data.toString('base64'),
        },
      });
    content.push({
      type: 'text',
      text:
        '(This PDF has no text layer — probably slides/scans exported as images.' +
        (meta.savedTo
          ? ` It was saved locally; open ${String(meta.savedTo)} to view it.)`
          : ' The PDF is attached as a resource.)'),
    });
  } else if (mime.startsWith('image/') && data.length <= c.cfg.maxInlineBytes) {
    content.push({ type: 'image', data: data.toString('base64'), mimeType: mime });
  } else if (!meta.savedTo && data.length <= c.cfg.maxInlineBytes) {
    content.push({
      type: 'resource',
      resource: {
        uri: `aules://file/${encodeURIComponent(name)}`,
        mimeType: mime,
        blob: data.toString('base64'),
      },
    });
  } else if (!meta.savedTo) {
    content.push({ type: 'text', text: 'File too large to inline and local saving is disabled.' });
  }
  return { content };
}

export function register(server: McpServer, ctx: Ctx) {
  defineTool(server, ctx, {
    name: 'aules_download_file',
    title: 'Download / read a file from Aules',
    kind: 'read',
    description:
      'Download a file from Aules by its fileurl (as returned by aules_get_course_contents, aules_get_assignment, etc.). Returns extracted text for PDFs and text files, images inline, and saves a copy to the download folder when local files are enabled. The token is only ever sent to Aules.',
    input: {
      url: z.string().url(),
      filename: z.string().optional(),
      save_copy: z.boolean().default(true),
    },
    handler: async ({ url, filename, save_copy }, c) =>
      fetchAndDescribe(c, url, filename, save_copy),
  });

  defineTool(server, ctx, {
    name: 'aules_read_resource',
    title: 'Read a course file/folder by activity id',
    kind: 'read',
    description:
      'Read the file(s) of a "File" or "Folder" activity (cmid) of a course. If the folder has several files and file_name is not given, lists them.',
    input: {
      course_id: courseIdField,
      cmid: z.number().int(),
      file_name: z.string().optional(),
      save_copy: z.boolean().default(true),
    },
    handler: async ({ course_id, cmid, file_name, save_copy }, c) => {
      const secs = await c.client.call<Array<{ modules: RawModule[] }>>(
        'core_course_get_contents',
        { courseid: course_id },
      );
      const mod = secs.flatMap((s) => s.modules).find((m) => m.id === cmid);
      if (!mod) return fail('Activity not found in that course.');
      const files = (mod.contents ?? []).filter((f) => f.type === 'file' && f.fileurl);
      if (!files.length)
        return fail(
          `This ${mod.modname} activity has no downloadable files${mod.url ? ` (open: ${mod.url})` : ''}.`,
        );
      const pick = file_name
        ? files.find((f) => f.filename === file_name)
        : files.length === 1
          ? files[0]
          : undefined;
      if (!pick)
        return json({
          message: 'Several files; call again with file_name.',
          files: files.map((f) => ({ name: f.filename, bytes: f.filesize })),
        });
      return fetchAndDescribe(c, pick.fileurl as string, pick.filename, save_copy);
    },
  });

  defineTool(server, ctx, {
    name: 'aules_upload_file',
    title: 'Upload a file to a draft area',
    kind: 'write',
    description:
      'Upload a file to MY private Aules draft area (nothing is delivered yet). Provide ONE of: path (local file; only when local files are enabled), content_base64, or content_text. Returns draft_itemid; pass it to aules_save_submission. To attach several files, pass the previous draft_itemid back in.',
    input: {
      filename: z
        .string()
        .optional()
        .describe('File name as it will appear in Aules (defaults to the local file name).'),
      path: z.string().optional().describe('Absolute path on the machine running this MCP server.'),
      content_base64: z.string().optional(),
      content_text: z.string().optional(),
      draft_itemid: z.number().int().optional().describe('Add to an existing draft area.'),
    },
    handler: async ({ filename, path: p, content_base64, content_text, draft_itemid }, c) => {
      const given = [p, content_base64, content_text].filter((x) => x !== undefined).length;
      if (given !== 1) return fail('Provide exactly one of path, content_base64 or content_text.');
      let data: Buffer;
      let name = filename;
      if (p) {
        if (!c.cfg.allowLocalFiles)
          return fail(
            'Reading local paths is disabled on this server (AULES_ALLOW_LOCAL_FILES=false). Send content_base64 instead.',
          );
        if (!path.isAbsolute(p)) return fail('path must be absolute.');
        data = await fs.readFile(p);
        name ??= path.basename(p);
      } else if (content_base64 !== undefined) {
        data = Buffer.from(content_base64, 'base64');
      } else {
        data = Buffer.from(content_text ?? '', 'utf8');
      }
      if (!name) return fail('filename is required when not uploading from a path.');
      const up = await c.client.upload(data, safeName(name), draft_itemid ?? 0);
      const list = c.drafts.get(up.itemid) ?? [];
      c.drafts.set(up.itemid, [...list.filter((x) => x !== up.filename), up.filename]);
      return json({
        uploaded: up.filename,
        bytes: data.length,
        draft_itemid: up.itemid,
        filesInDraft: c.drafts.get(up.itemid),
        next: 'Call aules_save_submission with this draft_itemid.',
      });
    },
  });
}
