import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { extractOfficeText } from '../src/util/office.js';

describe('extractOfficeText', () => {
  it('reads paragraphs from a docx', () => {
    const xml =
      '<w:document><w:body><w:p><w:r><w:t>Hola</w:t></w:r></w:p><w:p><w:r><w:t>Mundo &amp; más</w:t></w:r></w:p></w:body></w:document>';
    const zip = zipSync({ 'word/document.xml': strToU8(xml) });
    expect(extractOfficeText(zip, 'a.docx')).toBe('Hola\nMundo & más');
  });
  it('reads an odt and ignores unknown types', () => {
    const zip = zipSync({
      'content.xml': strToU8('<office:text><text:p>Uno</text:p><text:h>Dos</text:h></office:text>'),
    });
    expect(extractOfficeText(zip, 'a.odt')).toBe('Uno\nDos');
    expect(extractOfficeText(zip, 'a.zip')).toBeNull();
  });
});
