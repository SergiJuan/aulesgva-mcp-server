import { unzipSync, strFromU8 } from 'fflate';
import { htmlToText } from './html.js';

const xmlText = (xml: string, paraEnd: RegExp, extra: Array<[RegExp, string]> = []): string => {
  let s = xml.replace(paraEnd, '\n');
  for (const [re, rep] of extra) s = s.replace(re, rep);
  return htmlToText(s.replace(/<[^>]+>/g, ''));
};

/** Extract readable text from .docx / .odt / .pptx (zip + XML). Returns null for other types. */
export function extractOfficeText(data: Uint8Array, name: string): string | null {
  const ext = name.toLowerCase().split('.').pop();
  if (!ext || !['docx', 'odt', 'pptx', 'odp'].includes(ext)) return null;
  const files = unzipSync(data, {
    filter: (f) => /^(word\/document\.xml|content\.xml|ppt\/slides\/slide\d+\.xml)$/.test(f.name),
  });
  if (ext === 'docx') {
    const doc = files['word/document.xml'];
    return doc
      ? xmlText(strFromU8(doc), /<\/w:p>/g, [
          [/<w:tab\/>/g, '\t'],
          [/<w:br\/>/g, '\n'],
        ])
      : null;
  }
  if (ext === 'odt' || ext === 'odp') {
    const doc = files['content.xml'];
    return doc
      ? xmlText(strFromU8(doc), /<\/text:(p|h)>/g, [
          [/<text:tab\/>/g, '\t'],
          [/<text:line-break\/>/g, '\n'],
        ])
      : null;
  }
  const slides = Object.keys(files)
    .filter((k) => k.startsWith('ppt/slides/'))
    .sort((a, b) => Number(/(\d+)\.xml$/.exec(a)?.[1]) - Number(/(\d+)\.xml$/.exec(b)?.[1]));
  return slides
    .map((k, i) => `--- Slide ${i + 1} ---\n${xmlText(strFromU8(files[k]!), /<\/a:p>/g)}`)
    .join('\n\n');
}
