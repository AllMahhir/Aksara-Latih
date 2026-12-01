import path from 'path';
import { createRequire } from 'module';
import { pathToFileURL } from 'url';
import mammoth from 'mammoth';
import JSZip from 'jszip';
import WordExtractor from 'word-extractor';
import type { Part } from '@google/genai';

export interface ExtractedBlueprints {
  textSections: string[];
  rawSourceDocuments: Array<{
    sourceName: string;
    text: string;
  }>;
  binaryParts: Part[];
  fileNames: string[];
  materialProfile: MaterialDocumentProfile;
}

export interface MaterialDocumentProfile {
  totalChars: number;
  arabicCharCount: number;
  latinCharCount: number;
  arabicRatio: number;
  detectedSections: string[];
  hasTabularData: boolean;
  fileSummaries: Array<{
    name: string;
    chars: number;
    embeddedImages: number;
    kind: string;
  }>;
}

const MAX_CHARS_PER_FILE = 65000;
const MAX_TOTAL_COMBINED_TEXT_CHARS = 110000;
const MAX_RAG_CHARS_PER_FILE = 350000;
const MAX_RAG_TOTAL_CHARS = 750000;
const MAX_EMBEDDED_IMAGES_PER_FILE = 4;
const MAX_TOTAL_BINARY_PARTS = 10;

export function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    });
}

export function decodeTextBuffer(buffer: Buffer): string {
  if (buffer.length === 0) return '';

  // UTF-8 BOM
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return buffer.slice(3).toString('utf8').replace(/\r\n?/g, '\n').trim();
  }

  // UTF-16 LE BOM
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return buffer.slice(2).toString('utf16le').replace(/\r\n?/g, '\n').trim();
  }

  // UTF-16 BE BOM -> byte swap to LE
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    const swapped = Buffer.allocUnsafe(buffer.length - 2);
    for (let i = 2; i + 1 < buffer.length; i += 2) {
      swapped[i - 2] = buffer[i + 1];
      swapped[i - 1] = buffer[i];
    }
    return swapped.toString('utf16le').replace(/\r\n?/g, '\n').trim();
  }

  // Heuristic UTF-16 LE without BOM (lots of 0x00 odd bytes in ASCII sample)
  const sampleLen = Math.min(buffer.length, 400);
  if (sampleLen >= 16) {
    let oddZeroes = 0;
    let evenNonZero = 0;
    for (let i = 0; i + 1 < sampleLen; i += 2) {
      if (buffer[i] !== 0) evenNonZero += 1;
      if (buffer[i + 1] === 0) oddZeroes += 1;
    }
    if (evenNonZero > 4 && oddZeroes > sampleLen * 0.35) {
      return buffer.toString('utf16le').replace(/\u0000/g, '').replace(/\r\n?/g, '\n').trim();
    }
  }

  return buffer.toString('utf8').replace(/\u0000/g, '').replace(/\r\n?/g, '\n').trim();
}

export function extractXmlTextNodes(xml: string, tagPattern: RegExp): string {
  const parts: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = tagPattern.exec(xml)) !== null) {
    const clean = decodeXmlEntities(
      match[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
    );
    if (clean) {
      parts.push(clean);
    }
  }
  return parts.join(' ');
}

function formatMarkdownTable(rows: string[][]): string {
  const nonEmptyRows = rows
    .map((r) => r.map((cell) => cell.replace(/\|/g, '/').replace(/\s+/g, ' ').trim()))
    .filter((r) => r.some(Boolean));
  if (nonEmptyRows.length === 0) return '';

  const colCount = Math.max(...nonEmptyRows.map((r) => r.length));
  if (colCount <= 1) {
    return nonEmptyRows.map((r) => r[0] || '').filter(Boolean).join('\n');
  }

  const normalizedRows = nonEmptyRows.map((r) => {
    const copy = [...r];
    while (copy.length < colCount) copy.push('');
    return `| ${copy.join(' | ')} |`;
  });

  const separator = `| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`;
  if (normalizedRows.length >= 2) {
    return [normalizedRows[0], separator, ...normalizedRows.slice(1)].join('\n');
  }
  return normalizedRows.join('\n');
}

export function stripHtmlOrXml(raw: string): string {
  // First convert simple HTML tables into Markdown rows before stripping tags
  const withTables = raw.replace(/<table[\s\S]*?<\/table>/gi, (tableHtml) => {
    const rowMatches = tableHtml.match(/<tr[\s\S]*?<\/tr>/gi) || [];
    const tableRows: string[][] = [];
    for (const rowHtml of rowMatches) {
      const cells: string[] = [];
      const cellRegex = /<(?:td|th)(?:\s[^>]*)?>([\s\S]*?)<\/(?:td|th)>/gi;
      let cellMatch: RegExpExecArray | null;
      while ((cellMatch = cellRegex.exec(rowHtml)) !== null) {
        const cellText = decodeXmlEntities(
          cellMatch[1]
            .replace(/<br\s*\/?>/gi, ' / ')
            .replace(/<\/(?:p|div|li)>/gi, ' ')
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
        );
        cells.push(cellText);
      }
      if (cells.length > 0) {
        tableRows.push(cells);
      }
    }
    const md = formatMarkdownTable(tableRows);
    return md ? `\n${md}\n` : '\n';
  });

  return decodeXmlEntities(
    withTables
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<h([1-4])(?:\s[^>]*)?>([\s\S]*?)<\/h\1>/gi, (_m, _lvl, inner) => {
        const cleanHeading = inner.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        return cleanHeading ? `\n### ${cleanHeading}\n` : '\n';
      })
      .replace(/<li(?:\s[^>]*)?>([\s\S]*?)<\/li>/gi, (_m, inner) => {
        const cleanLi = inner.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        return cleanLi ? `\n- ${cleanLi}` : '';
      })
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|tr|h[1-6])>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n[ \t]+/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  );
}

export function stripRtf(rtf: string): string {
  return decodeXmlEntities(
    rtf
      .replace(/\\u(-?\d+)\??/g, (_m, numStr) => {
        let code = Number(numStr);
        if (!Number.isFinite(code)) return '';
        if (code < 0) code += 65536;
        return code >= 32 ? String.fromCodePoint(code) : '';
      })
      .replace(/\\'([0-9a-fA-F]{2})/g, (_m, hex) => {
        const byte = Number.parseInt(hex, 16);
        return byte >= 32 ? String.fromCharCode(byte) : ' ';
      })
      .replace(/\\(?:par|line|row)\b/gi, '\n')
      .replace(/\\(?:tab|cell)\b/gi, ' | ')
      .replace(/\{\\(?:fonttbl|colortbl|stylesheet|info|pict|object|header|footer)[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/gi, ' ')
      .replace(/\{\\[^{}]*\}/g, ' ')
      .replace(/\\[a-z]+-?\d*\s?/gi, ' ')
      .replace(/[{}]/g, ' ')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n[ \t]+/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  );
}

export function extractReadableBinaryFallback(buffer: Buffer): string {
  const asciiMatches = buffer.toString('latin1').match(/[\x20-\x7E\r\n]{4,}/g) || [];
  const utf16Text = buffer.toString('utf16le');
  // Preserve Latin Extended, Indonesian accents, Arabic (\u0600-\u06FF), and Javanese (\uA980-\uA9DF)
  const utf16Matches =
    utf16Text.match(
      /[\u0020-\u007E\u00A0-\u024F\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uA980-\uA9DF]{3,}/g
    ) || [];
  const combined = [...utf16Matches, ...asciiMatches]
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(
      (s) =>
        (/[\p{L}\p{N}]{2,}/u.test(s)) &&
        !/^(Microsoft|Root Entry|WordDocument|PowerPoint|SummaryInformation|DocumentSummaryInformation|Times New Roman|Calibri|Arial|Cambria|Normal\.dotm?)$/i.test(
          s
        )
    );
  const unique = Array.from(new Set(combined)).slice(0, 900);
  return unique.join('\n').slice(0, 45000);
}

async function extractEmbeddedImagesFromZip(
  zip: JSZip,
  prefix: string,
  maxImages = MAX_EMBEDDED_IMAGES_PER_FILE
): Promise<Part[]> {
  const imageEntries = Object.keys(zip.files)
    .filter((name) => name.startsWith(prefix) && /\.(png|jpe?g|webp)$/i.test(name))
    .sort();

  const imageParts: Part[] = [];
  for (const imgPath of imageEntries) {
    if (imageParts.length >= maxImages) break;
    try {
      const buf = await zip.files[imgPath].async('nodebuffer');
      // Skip tiny icon/bullet assets (< 1.5 KB) while keeping real diagrams/screenshots/tables
      if (buf.length > 1500 && buf.length <= 5 * 1024 * 1024) {
        const ext = path.extname(imgPath).toLowerCase();
        const mimeType =
          ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
        imageParts.push({
          inlineData: {
            mimeType,
            data: buf.toString('base64'),
          },
        });
      }
    } catch {
      // Skip unreadable embedded image
    }
  }
  return imageParts;
}

function extractWordRunText(paragraphXml: string): string {
  const withStructure = paragraphXml
    .replace(/<w:tab(?:\s[^>]*)?\/>/g, ' \t ')
    .replace(/<w:(?:br|cr)(?:\s[^>]*)?\/>/g, '\n');

  const parts: string[] = [];
  const tokenRegex = /<(?:w:t|m:t|w:delText)(?:\s[^>]*)?>([\s\S]*?)<\/(?:w:t|m:t|w:delText)>|(\n|\t)/g;
  let match: RegExpExecArray | null;
  while ((match = tokenRegex.exec(withStructure)) !== null) {
    if (match[2]) {
      parts.push(match[2] === '\t' ? ' ' : '\n');
    } else if (match[1]) {
      parts.push(decodeXmlEntities(match[1]));
    }
  }
  return parts
    .join('')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ ]{2,}/g, ' ')
    .trim();
}

export function extractStructuredDocxXml(xml: string): string {
  const blocks: string[] = [];
  const bodyMatch = xml.match(/<w:body(?:\s[^>]*)?>([\s\S]*)<\/w:body>/i);
  const targetXml = bodyMatch ? bodyMatch[1] : xml;

  // Replace top-level tables with structured markers while scanning paragraphs in exact document order
  const tokenRegex = /<w:tbl(?:\s[^>]*)?>[\s\S]*?<\/w:tbl>|<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(targetXml)) !== null) {
    const chunk = match[0];
    if (chunk.startsWith('<w:tbl')) {
      const rows: string[][] = [];
      const trRegex = /<w:tr(?:\s[^>]*)?>([\s\S]*?)<\/w:tr>/g;
      let trMatch: RegExpExecArray | null;
      while ((trMatch = trRegex.exec(chunk)) !== null) {
        const cells: string[] = [];
        const tcRegex = /<w:tc(?:\s[^>]*)?>([\s\S]*?)<\/w:tc>/g;
        let tcMatch: RegExpExecArray | null;
        while ((tcMatch = tcRegex.exec(trMatch[1])) !== null) {
          const paraTexts: string[] = [];
          const cellPRegex = /<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/g;
          let pMatch: RegExpExecArray | null;
          while ((pMatch = cellPRegex.exec(tcMatch[1])) !== null) {
            const pText = extractWordRunText(pMatch[0]);
            if (pText) paraTexts.push(pText);
          }
          cells.push(paraTexts.join(' ; '));
        }
        if (cells.length > 0) rows.push(cells);
      }
      const tableMd = formatMarkdownTable(rows);
      if (tableMd) blocks.push(tableMd);
    } else {
      const text = extractWordRunText(chunk);
      if (!text) continue;
      const isHeading = /<w:pStyle\b[^>]*w:val="(?:Heading|Judul|Title|Subtitle)[^"]*"/i.test(chunk);
      const isListItem = /<w:numPr\b/i.test(chunk);
      if (isHeading) {
        blocks.push(`### ${text}`);
      } else if (isListItem && !/^[-•*\d]+[.)]?\s/.test(text)) {
        blocks.push(`- ${text}`);
      } else {
        blocks.push(text);
      }
    }
  }

  return blocks.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export async function extractFromDocx(buffer: Buffer): Promise<{ text: string; images: Part[] }> {
  const zip = await JSZip.loadAsync(buffer);
  const sections: string[] = [];

  if (zip.files['word/document.xml']) {
    const docXml = await zip.files['word/document.xml'].async('string');
    const structured = extractStructuredDocxXml(docXml);
    if (structured) sections.push(structured);
  }

  // Fallback / enrichment via mammoth if direct XML yielded very little
  if (sections.join('\n').length < 40) {
    try {
      const htmlRes = await mammoth.convertToHtml({ buffer });
      if (htmlRes.value && htmlRes.value.trim()) {
        const htmlCleaned = stripHtmlOrXml(htmlRes.value);
        if (htmlCleaned) sections.push(htmlCleaned);
      }
    } catch {
      try {
        const rawRes = await mammoth.extractRawText({ buffer });
        if (rawRes.value && rawRes.value.trim()) {
          sections.push(rawRes.value.trim());
        }
      } catch {
        // Ignore
      }
    }
  }

  // Include non-empty headers, footers, footnotes, and endnotes
  const extraXmlPaths = Object.keys(zip.files)
    .filter((n) => /^word\/(?:header|footer|footnotes|endnotes)\d*\.xml$/i.test(n))
    .sort();
  for (const extraPath of extraXmlPaths) {
    try {
      const xml = await zip.files[extraPath].async('string');
      const extraText = extractStructuredDocxXml(xml);
      if (extraText && extraText.length >= 4) {
        const label = /footnotes/i.test(extraPath)
          ? '[Catatan Kaki]'
          : /endnotes/i.test(extraPath)
            ? '[Catatan Akhir]'
            : /header/i.test(extraPath)
              ? '[Header Dokumen]'
              : '[Footer Dokumen]';
        sections.push(`${label}\n${extraText}`);
      }
    } catch {
      // Skip malformed auxiliary XML
    }
  }

  const text = sections.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
  // Extract embedded media whenever text is sparse OR the document contains visual media (diagrams, screenshots of kisi-kisi)
  const mediaFiles = Object.keys(zip.files).filter(
    (name) => name.startsWith('word/media/') && /\.(png|jpe?g|webp)$/i.test(name)
  );
  const shouldExtractImages = text.length < 2500 || mediaFiles.length > 0;
  const images = shouldExtractImages ? await extractEmbeddedImagesFromZip(zip, 'word/media/') : [];
  return { text, images };
}

function extractDrawingMlTextStructured(xml: string): string {
  const blocks: string[] = [];
  const tokenRegex = /<a:tbl(?:\s[^>]*)?>[\s\S]*?<\/a:tbl>|<a:p(?:\s[^>]*)?>[\s\S]*?<\/a:p>/g;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(xml)) !== null) {
    const chunk = match[0];
    if (chunk.startsWith('<a:tbl')) {
      const rows: string[][] = [];
      const trRegex = /<a:tr(?:\s[^>]*)?>([\s\S]*?)<\/a:tr>/g;
      let trMatch: RegExpExecArray | null;
      while ((trMatch = trRegex.exec(chunk)) !== null) {
        const cells: string[] = [];
        const tcRegex = /<a:tc(?:\s[^>]*)?>([\s\S]*?)<\/a:tc>/g;
        let tcMatch: RegExpExecArray | null;
        while ((tcMatch = tcRegex.exec(trMatch[1])) !== null) {
          const cellText = extractXmlTextNodes(tcMatch[1], /<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/g);
          cells.push(cellText);
        }
        if (cells.length > 0) rows.push(cells);
      }
      const mdTable = formatMarkdownTable(rows);
      if (mdTable) blocks.push(mdTable);
    } else {
      const pText = extractXmlTextNodes(chunk, /<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/g);
      if (pText) blocks.push(pText);
    }
  }

  return blocks.join('\n').trim();
}

export async function extractFromPptx(buffer: Buffer): Promise<{ text: string; images: Part[] }> {
  const zip = await JSZip.loadAsync(buffer);
  const slidePaths = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((a, b) => {
      const numA = Number(a.match(/slide(\d+)\.xml/i)?.[1] || 0);
      const numB = Number(b.match(/slide(\d+)\.xml/i)?.[1] || 0);
      return numA - numB;
    });

  const sections: string[] = [];
  for (const slidePath of slidePaths) {
    const slideNum = slidePath.match(/slide(\d+)\.xml/i)?.[1] || '?';
    const xml = await zip.files[slidePath].async('string');
    const slideText =
      extractDrawingMlTextStructured(xml) ||
      extractXmlTextNodes(xml, /<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/g);

    const notePath = `ppt/notesSlides/notesSlide${slideNum}.xml`;
    let noteText = '';
    if (zip.files[notePath]) {
      const noteXml = await zip.files[notePath].async('string');
      noteText =
        extractDrawingMlTextStructured(noteXml) ||
        extractXmlTextNodes(noteXml, /<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/g);
    }

    if (slideText || noteText) {
      sections.push(
        `### Slide ${slideNum}\n${slideText}${noteText ? `\nCatatan Pembicara: ${noteText}` : ''}`
      );
    }
  }

  // Include SmartArt diagrams & charts if present
  const diagramPaths = Object.keys(zip.files)
    .filter((name) => /^ppt\/(?:diagrams\/data|charts\/chart)\d+\.xml$/i.test(name))
    .sort();
  for (const diagPath of diagramPaths) {
    const xml = await zip.files[diagPath].async('string');
    const diagText = extractXmlTextNodes(xml, /<(?:a|c):t(?:\s[^>]*)?>([\s\S]*?)<\/(?:a|c):t>/g);
    if (diagText) {
      sections.push(`[Diagram/Grafik Slide]\n${diagText}`);
    }
  }

  const text = sections.join('\n\n').trim();
  const mediaFiles = Object.keys(zip.files).filter(
    (name) => name.startsWith('ppt/media/') && /\.(png|jpe?g|webp)$/i.test(name)
  );
  const shouldExtractImages = text.length < 2500 || mediaFiles.length > 0;
  const images = shouldExtractImages ? await extractEmbeddedImagesFromZip(zip, 'ppt/media/') : [];
  return { text, images };
}

export async function extractFromDoc(buffer: Buffer): Promise<string> {
  const head = buffer.slice(0, 512).toString('utf8').trimStart();
  if (head.startsWith('{\\rtf')) {
    return stripRtf(decodeTextBuffer(buffer));
  }
  if (/^(<!doctype|<html|<xml|<\?xml|MIME-Version:)/i.test(head)) {
    return stripHtmlOrXml(decodeTextBuffer(buffer));
  }

  try {
    const extractor = new WordExtractor();
    const doc = await extractor.extract(buffer);
    const body = [doc.getHeaders(), doc.getBody(), doc.getFooters()]
      .map((s) => (s || '').trim())
      .filter(Boolean)
      .join('\n\n')
      .trim();
    if (body) return body;
  } catch {
    // Fallback below
  }

  // Some users rename .docx as .doc
  if (buffer[0] === 0x50 && buffer[1] === 0x4b) {
    try {
      const { text } = await extractFromDocx(buffer);
      if (text) return text;
    } catch {
      // Ignore
    }
  }

  return extractReadableBinaryFallback(buffer);
}

function columnLettersToIndex(colRef: string): number {
  const letters = colRef.replace(/[^A-Z]/gi, '').toUpperCase();
  let idx = 0;
  for (let i = 0; i < letters.length; i += 1) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, idx - 1);
}

export async function extractTextFromXlsx(buffer: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(buffer);
  const sharedStrings: string[] = [];

  if (zip.files['xl/sharedStrings.xml']) {
    const sharedXml = await zip.files['xl/sharedStrings.xml'].async('string');
    const siRegex = /<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g;
    let siMatch: RegExpExecArray | null;
    while ((siMatch = siRegex.exec(sharedXml)) !== null) {
      const strVal = extractXmlTextNodes(siMatch[1], /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g);
      sharedStrings.push(strVal);
    }
  }

  // Resolve human-readable sheet names from workbook.xml
  const sheetNames: string[] = [];
  if (zip.files['xl/workbook.xml']) {
    const wbXml = await zip.files['xl/workbook.xml'].async('string');
    const sheetRegex = /<sheet\b[^>]*name="([^"]+)"/gi;
    let sMatch: RegExpExecArray | null;
    while ((sMatch = sheetRegex.exec(wbXml)) !== null) {
      sheetNames.push(decodeXmlEntities(sMatch[1]));
    }
  }

  const sheetPaths = Object.keys(zip.files)
    .filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(n))
    .sort((a, b) => {
      const numA = Number(a.match(/sheet(\d+)\.xml/i)?.[1] || 0);
      const numB = Number(b.match(/sheet(\d+)\.xml/i)?.[1] || 0);
      return numA - numB;
    });

  const sections: string[] = [];
  for (let idx = 0; idx < sheetPaths.length; idx += 1) {
    const sheetPath = sheetPaths[idx];
    const sheetTitle = sheetNames[idx] || `Sheet ${idx + 1}`;
    const xml = await zip.files[sheetPath].async('string');

    const rows: string[][] = [];
    const rowRegex = /<row(?:\s[^>]*)?>([\s\S]*?)<\/row>/g;
    let rowMatch: RegExpExecArray | null;

    while ((rowMatch = rowRegex.exec(xml)) !== null) {
      const rowCells: string[] = [];
      const cellRegex = /<c\b([^>]*)(?:\/>|>([\s\S]*?)<\/c>)/g;
      let cellMatch: RegExpExecArray | null;

      while ((cellMatch = cellRegex.exec(rowMatch[1])) !== null) {
        const attrs = cellMatch[1] || '';
        const inner = cellMatch[2] || '';
        const refMatch = attrs.match(/\br="([A-Z]+\d+)"/i);
        const typeMatch = attrs.match(/\bt="([^"]+)"/i);
        const cellType = (typeMatch?.[1] || '').toLowerCase();

        let valueText = '';
        if (cellType === 's') {
          const vMatch = inner.match(/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/i);
          const sharedIdx = Number(vMatch?.[1]?.trim());
          if (Number.isInteger(sharedIdx) && sharedIdx >= 0 && sharedIdx < sharedStrings.length) {
            valueText = sharedStrings[sharedIdx];
          }
        } else if (cellType === 'inlinestr') {
          valueText = extractXmlTextNodes(inner, /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g);
        } else if (cellType === 'b') {
          const vMatch = inner.match(/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/i);
          valueText = vMatch?.[1]?.trim() === '1' ? 'TRUE' : 'FALSE';
        } else {
          const vMatch = inner.match(/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/i);
          if (vMatch && vMatch[1].trim()) {
            valueText = decodeXmlEntities(vMatch[1].trim());
          } else {
            const inlineFallback = extractXmlTextNodes(inner, /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g);
            if (inlineFallback) valueText = inlineFallback;
          }
        }

        if (!valueText) continue;

        if (refMatch) {
          const colIdx = Math.min(40, columnLettersToIndex(refMatch[1]));
          while (rowCells.length < colIdx) rowCells.push('');
          rowCells[colIdx] = valueText;
        } else {
          rowCells.push(valueText);
        }
      }

      if (rowCells.some(Boolean)) {
        // Trim trailing empty cells
        while (rowCells.length > 0 && !rowCells[rowCells.length - 1]) {
          rowCells.pop();
        }
        rows.push(rowCells);
      }
    }

    const formatted = formatMarkdownTable(rows);
    if (formatted) {
      sections.push(`### Sheet: ${sheetTitle}\n${formatted}`);
    }
  }

  return sections.join('\n\n').trim();
}

export async function extractTextFromOdf(buffer: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(buffer);
  const contentFile = zip.files['content.xml'];
  if (!contentFile) return '';
  const xml = await contentFile.async('string');

  const blocks: string[] = [];
  const tokenRegex =
    /<table:table(?:\s[^>]*)?>[\s\S]*?<\/table:table>|<text:(?:h|p)(?:\s[^>]*)?>[\s\S]*?<\/text:(?:h|p)>/g;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(xml)) !== null) {
    const chunk = match[0];
    if (chunk.startsWith('<table:table')) {
      const rows: string[][] = [];
      const rowRegex = /<table:table-row(?:\s[^>]*)?>([\s\S]*?)<\/table:table-row>/g;
      let rMatch: RegExpExecArray | null;
      while ((rMatch = rowRegex.exec(chunk)) !== null) {
        const cells: string[] = [];
        const cellRegex = /<table:table-cell(?:\s[^>]*)?>([\s\S]*?)<\/table:table-cell>/g;
        let cMatch: RegExpExecArray | null;
        while ((cMatch = cellRegex.exec(rMatch[1])) !== null) {
          const cellText = decodeXmlEntities(
            cMatch[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
          );
          cells.push(cellText);
        }
        if (cells.some(Boolean)) rows.push(cells);
      }
      const md = formatMarkdownTable(rows);
      if (md) blocks.push(md);
    } else if (chunk.startsWith('<text:h')) {
      const heading = decodeXmlEntities(chunk.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
      if (heading) blocks.push(`### ${heading}`);
    } else {
      const p = decodeXmlEntities(chunk.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
      if (p) blocks.push(p);
    }
  }

  return blocks.length > 0 ? blocks.join('\n').replace(/\n{3,}/g, '\n\n').trim() : stripHtmlOrXml(xml);
}

function formatDelimitedText(raw: string, delimiter: ',' | '\t'): string {
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return '';
  if (lines.length > 400) return raw; // Keep very large sheets compact without doubling separators

  const rows = lines.slice(0, 250).map((line) => {
    if (delimiter === '\t') {
      return line.split('\t').map((c) => c.trim());
    }
    const cols: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        cols.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    cols.push(current.trim());
    return cols;
  });

  return formatMarkdownTable(rows) || raw;
}

/**
 * Slices large extracted documents evenly across Beginning (45%), Middle (25%), and End (30%)
 * aligned to line breaks so later chapters/slides/sheets are never discarded silently.
 */
export function smartSliceDocumentText(text: string, maxChars = MAX_CHARS_PER_FILE): string {
  const clean = text.replace(/\r\n?/g, '\n').trim();
  if (clean.length <= maxChars) return clean;

  const headBudget = Math.floor(maxChars * 0.45);
  const midBudget = Math.floor(maxChars * 0.25);
  const tailBudget = maxChars - headBudget - midBudget - 120;

  const cutAtNewlineBefore = (idx: number): number => {
    const nl = clean.lastIndexOf('\n', idx);
    return nl > idx - 600 && nl > 0 ? nl : idx;
  };
  const cutAtNewlineAfter = (idx: number): number => {
    const nl = clean.indexOf('\n', idx);
    return nl !== -1 && nl < idx + 600 ? nl + 1 : idx;
  };

  const headEnd = cutAtNewlineBefore(headBudget);
  const midCenter = Math.floor(clean.length * 0.52);
  const midStart = cutAtNewlineAfter(Math.max(headEnd + 50, midCenter - Math.floor(midBudget / 2)));
  const midEnd = cutAtNewlineBefore(Math.min(clean.length - tailBudget - 50, midStart + midBudget));
  const tailStart = cutAtNewlineAfter(Math.max(midEnd + 50, clean.length - tailBudget));

  const headPart = clean.slice(0, headEnd).trim();
  const midPart = clean.slice(midStart, midEnd).trim();
  const tailPart = clean.slice(tailStart).trim();

  return [
    headPart,
    '\n[... bagian dokumen di antara awal dan tengah diringkas untuk efisiensi konteks ...]\n',
    midPart,
    '\n[... bagian dokumen menuju akhir diringkas untuk efisiensi konteks ...]\n',
    tailPart,
  ]
    .filter(Boolean)
    .join('\n');
}

export function analyzeMaterialProfile(
  combinedText: string,
  fileSummaries: MaterialDocumentProfile['fileSummaries']
): MaterialDocumentProfile {
  const arabicMatches = combinedText.match(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/g) || [];
  const latinMatches = combinedText.match(/[A-Za-z]/g) || [];
  const arabicCharCount = arabicMatches.length;
  const latinCharCount = latinMatches.length;
  const totalScript = arabicCharCount + latinCharCount;
  const arabicRatio = totalScript > 0 ? Number((arabicCharCount / totalScript).toFixed(3)) : 0;

  const detectedSections: string[] = [];
  const seenSections = new Set<string>();
  const lines = combinedText.split('\n');
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.length > 130) continue;
    const isHeading =
      /^#{1,4}\s+.+/.test(line) ||
      /^(?:bab|unit|modul|kompetensi|indikator|topik|materi|slide|sheet|kd|ki|cp|tp)\s*[\d.:a-zA-Z-]*/i.test(
        line
      ) ||
      /^\d+(?:\.\d+){0,2}[.)]\s+[A-Z\u0600-\u06FF]/.test(line);

    if (isHeading) {
      const normalized = line.replace(/^#{1,4}\s+/, '').replace(/\s+/g, ' ').trim();
      if (normalized.length >= 4 && !seenSections.has(normalized.toLowerCase())) {
        seenSections.add(normalized.toLowerCase());
        detectedSections.push(normalized);
        if (detectedSections.length >= 36) break;
      }
    }
  }

  const hasTabularData = /^\|[^|\n]+\|[^|\n]+\|/m.test(combinedText);

  return {
    totalChars: combinedText.length,
    arabicCharCount,
    latinCharCount,
    arabicRatio,
    detectedSections,
    hasTabularData,
    fileSummaries,
  };
}

const MAX_PDF_PAGES = 180;
let pdfWorkerConfigured = false;

interface PdfExtractedResult {
  text: string;
  numPages: number;
  avgCharsPerPage: number;
}

export async function extractTextFromPdf(buffer: Buffer): Promise<PdfExtractedResult> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  if (!pdfWorkerConfigured) {
    try {
      const require = createRequire(import.meta.url);
      const workerPath = require.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs');
      pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(workerPath).href;
      pdfWorkerConfigured = true;
    } catch {
      // Ignore if default resolution is already active
    }
  }

  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    disableFontFace: true,
    verbosity: 0,
  });

  try {
    const pdfDoc = await loadingTask.promise;
    const totalPages = Math.max(0, pdfDoc.numPages || 0);
    const pagesToRead = Math.min(totalPages, MAX_PDF_PAGES);
    const pageBlocks: string[] = [];
    let totalExtractedChars = 0;

    for (let pageNum = 1; pageNum <= pagesToRead; pageNum++) {
      const page = await pdfDoc.getPage(pageNum);
      const content = await page.getTextContent();
      const rawItems = (content.items || []) as Array<{
        str?: string;
        transform?: number[];
        width?: number;
        hasEOL?: boolean;
      }>;

      type PositionedToken = { str: string; x: number; y: number; width: number };
      const lineBuckets: Array<{ y: number; tokens: PositionedToken[] }> = [];

      for (const item of rawItems) {
        const str = String(item.str || '').replace(/\s+/g, ' ');
        if (!str.trim()) continue;
        const transform = Array.isArray(item.transform) ? item.transform : [1, 0, 0, 1, 0, 0];
        const x = Number(transform[4]) || 0;
        const y = Number(transform[5]) || 0;
        const width = Number(item.width) || 0;

        let bucket = lineBuckets.find((b) => Math.abs(b.y - y) <= 3.2);
        if (!bucket) {
          bucket = { y, tokens: [] };
          lineBuckets.push(bucket);
        }
        bucket.tokens.push({ str: str.trim(), x, y, width });
      }

      // Sort top-to-bottom (PDF y increases upward)
      lineBuckets.sort((a, b) => b.y - a.y);

      const pageLines: string[] = [];
      for (const bucket of lineBuckets) {
        if (bucket.tokens.length === 0) continue;
        const rawJoined = bucket.tokens.map((t) => t.str).join(' ');
        const arabicCount = (
          rawJoined.match(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/g) || []
        ).length;
        const latinCount = (rawJoined.match(/[A-Za-z]/g) || []).length;
        const isArabicLine = arabicCount > latinCount && arabicCount >= 3;

        const ordered = [...bucket.tokens].sort((a, b) =>
          isArabicLine ? b.x - a.x : a.x - b.x
        );

        let lineOut = '';
        for (let i = 0; i < ordered.length; i++) {
          const cur = ordered[i];
          if (i === 0) {
            lineOut = cur.str;
            continue;
          }
          const prev = ordered[i - 1];
          const gap = isArabicLine
            ? prev.x - (cur.x + cur.width)
            : cur.x - (prev.x + prev.width);
          lineOut += gap >= 22 ? ` | ${cur.str}` : ` ${cur.str}`;
        }

        const cleanedLine = lineOut.replace(/\s+/g, ' ').trim();
        if (cleanedLine) {
          pageLines.push(cleanedLine);
        }
      }

      const pageText = pageLines.join('\n').trim();
      if (pageText) {
        totalExtractedChars += pageText.length;
        pageBlocks.push(`## Halaman ${pageNum}\n${pageText}`);
      }
      page.cleanup?.();
    }

    if (totalPages > pagesToRead) {
      pageBlocks.push(
        `[Catatan: Dokumen PDF memiliki ${totalPages} halaman; ${pagesToRead} halaman pertama telah diekstrak ke indeks materi.]`
      );
    }

    const combinedText = pageBlocks.join('\n\n').trim();
    const avgCharsPerPage =
      pagesToRead > 0 ? Math.round(totalExtractedChars / pagesToRead) : 0;

    return {
      text: combinedText,
      numPages: totalPages,
      avgCharsPerPage,
    };
  } finally {
    try {
      await loadingTask.destroy();
    } catch {
      // Ignore cleanup errors
    }
  }
}

export async function extractBlueprintsFromFiles(
  files: Array<{ originalname?: string; mimetype?: string; buffer: Buffer }>
): Promise<ExtractedBlueprints> {
  const textSections: string[] = [];
  const rawSourceDocuments: Array<{ sourceName: string; text: string }> = [];
  const binaryParts: Part[] = [];
  const fileNames: string[] = [];
  const fileSummaries: MaterialDocumentProfile['fileSummaries'] = [];
  let totalRawRagChars = 0;

  for (const file of files) {
    const originalName = file.originalname || 'dokumen';
    const ext = path.extname(originalName).toLowerCase();
    const mime = (file.mimetype || '').toLowerCase();
    fileNames.push(originalName);

    if (ext === '.pdf' || mime === 'application/pdf') {
      let pdfResult: PdfExtractedResult = { text: '', numPages: 0, avgCharsPerPage: 0 };
      try {
        pdfResult = await extractTextFromPdf(file.buffer);
      } catch (pdfErr) {
        console.warn(`Ekstraksi teks PDF "${originalName}" fallback ke pembacaan visual:`, pdfErr);
      }

      const hasRichPdfText = pdfResult.text.length >= 120;
      const shouldAttachPdfBinary =
        !hasRichPdfText ||
        pdfResult.avgCharsPerPage < 70 ||
        (file.buffer.length <= 4 * 1024 * 1024 && pdfResult.numPages <= 25);

      if (shouldAttachPdfBinary && binaryParts.length < MAX_TOTAL_BINARY_PARTS) {
        binaryParts.push({
          inlineData: {
            mimeType: 'application/pdf',
            data: file.buffer.toString('base64'),
          },
        });
      }

      if (hasRichPdfText) {
        const ragRemaining = Math.max(0, MAX_RAG_TOTAL_CHARS - totalRawRagChars);
        if (ragRemaining > 100) {
          const ragSlice = pdfResult.text.slice(0, Math.min(MAX_RAG_CHARS_PER_FILE, ragRemaining));
          rawSourceDocuments.push({
            sourceName: originalName,
            text: ragSlice,
          });
          totalRawRagChars += ragSlice.length;
        }

        const remainingTotalBudget = Math.max(
          18000,
          MAX_TOTAL_COMBINED_TEXT_CHARS - textSections.join('\n\n').length
        );
        const perFileBudget = Math.min(MAX_CHARS_PER_FILE, remainingTotalBudget);
        const sliced = smartSliceDocumentText(pdfResult.text, perFileBudget);
        textSections.push(
          `=== Isi Materi PDF "${originalName}" (${pdfResult.numPages} halaman) ===\n${sliced}`
        );
      } else {
        textSections.push(
          `[Lampiran PDF: "${originalName}" — baca seluruh halaman, tabel kisi-kisi, teks, rumus, dan diagram pada dokumen PDF terlampir.]`
        );
      }

      fileSummaries.push({
        name: originalName,
        chars: pdfResult.text.length,
        embeddedImages: shouldAttachPdfBinary ? 1 : 0,
        kind: 'pdf',
      });
      continue;
    }

    if (
      ['.png', '.jpg', '.jpeg', '.webp'].includes(ext) ||
      mime.startsWith('image/')
    ) {
      const safeMime =
        ext === '.png'
          ? 'image/png'
          : ext === '.webp'
            ? 'image/webp'
            : 'image/jpeg';
      if (binaryParts.length < MAX_TOTAL_BINARY_PARTS) {
        binaryParts.push({
          inlineData: {
            mimeType: mime.startsWith('image/') ? mime : safeMime,
            data: file.buffer.toString('base64'),
          },
        });
      }
      textSections.push(
        `[Lampiran Gambar Kisi-kisi: "${originalName}" — baca seluruh teks, kolom tabel, angka, huruf Arab/Jawa, dan diagram pada gambar terlampir.]`
      );
      fileSummaries.push({
        name: originalName,
        chars: 0,
        embeddedImages: 1,
        kind: 'image',
      });
      continue;
    }

    let extractedText = '';
    let embeddedImages: Part[] = [];

    try {
      if (ext === '.docx') {
        const res = await extractFromDocx(file.buffer);
        extractedText = res.text;
        embeddedImages = res.images;
      } else if (ext === '.pptx') {
        const res = await extractFromPptx(file.buffer);
        extractedText = res.text;
        embeddedImages = res.images;
      } else if (ext === '.doc') {
        extractedText = await extractFromDoc(file.buffer);
      } else if (ext === '.ppt') {
        if (file.buffer[0] === 0x50 && file.buffer[1] === 0x4b) {
          const res = await extractFromPptx(file.buffer);
          extractedText = res.text;
          embeddedImages = res.images;
        } else {
          extractedText = extractReadableBinaryFallback(file.buffer);
        }
      } else if (ext === '.xlsx') {
        extractedText = await extractTextFromXlsx(file.buffer);
      } else if (['.odt', '.odp', '.ods'].includes(ext)) {
        extractedText = await extractTextFromOdf(file.buffer);
      } else if (ext === '.rtf') {
        extractedText = stripRtf(decodeTextBuffer(file.buffer));
      } else if (ext === '.html' || ext === '.htm' || mime === 'text/html') {
        extractedText = stripHtmlOrXml(decodeTextBuffer(file.buffer));
      } else if (ext === '.csv') {
        extractedText = formatDelimitedText(decodeTextBuffer(file.buffer), ',');
      } else if (ext === '.tsv') {
        extractedText = formatDelimitedText(decodeTextBuffer(file.buffer), '\t');
      } else if (
        ['.txt', '.md', '.json'].includes(ext) ||
        mime.startsWith('text/')
      ) {
        extractedText = decodeTextBuffer(file.buffer);
      } else {
        extractedText = decodeTextBuffer(file.buffer);
      }
    } catch (err) {
      console.warn(`Gagal mengekstrak ${originalName}:`, err);
    }

    const availableImageSlots = Math.max(0, MAX_TOTAL_BINARY_PARTS - binaryParts.length);
    const attachedImages = embeddedImages.slice(0, availableImageSlots);
    if (attachedImages.length > 0) {
      binaryParts.push(...attachedImages);
      textSections.push(
        `[Lampiran ${attachedImages.length} Gambar/Tabel Visual dari "${originalName}" — ikut dibaca sebagai referensi materi.]`
      );
    }

    if (extractedText) {
      const ragRemaining = Math.max(0, MAX_RAG_TOTAL_CHARS - totalRawRagChars);
      if (ragRemaining > 100) {
        const ragSlice = extractedText.slice(0, Math.min(MAX_RAG_CHARS_PER_FILE, ragRemaining));
        rawSourceDocuments.push({
          sourceName: originalName,
          text: ragSlice,
        });
        totalRawRagChars += ragSlice.length;
      }

      const remainingTotalBudget = Math.max(
        18000,
        MAX_TOTAL_COMBINED_TEXT_CHARS - textSections.join('\n\n').length
      );
      const perFileBudget = Math.min(MAX_CHARS_PER_FILE, remainingTotalBudget);
      const sliced = smartSliceDocumentText(extractedText, perFileBudget);
      textSections.push(`=== Isi Materi/Kisi-kisi dari "${originalName}" ===\n${sliced}`);
      fileSummaries.push({
        name: originalName,
        chars: extractedText.length,
        embeddedImages: attachedImages.length,
        kind: ext.replace(/^\./, '') || 'text',
      });
    } else if (attachedImages.length > 0) {
      fileSummaries.push({
        name: originalName,
        chars: 0,
        embeddedImages: attachedImages.length,
        kind: ext.replace(/^\./, '') || 'visual',
      });
    } else {
      throw new Error(
        `File "${originalName}" tidak berisi teks yang dapat dibaca (kemungkinan file terenkripsi atau format biner lama kosong). Silakan ekspor ke PDF atau .docx/.pptx, atau tempel teksnya langsung.`
      );
    }
  }

  const profileBasis =
    rawSourceDocuments.length > 0
      ? rawSourceDocuments.map((d) => d.text).join('\n\n')
      : textSections.join('\n\n');
  const materialProfile = analyzeMaterialProfile(profileBasis, fileSummaries);
  return { textSections, rawSourceDocuments, binaryParts, fileNames, materialProfile };
}
