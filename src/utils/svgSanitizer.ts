const MAX_SVG_LENGTH = 12000;

const DANGEROUS_SVG_TAGS = [
  'script',
  'foreignObject',
  'style',
  'iframe',
  'object',
  'embed',
  'image',
  'use',
  'audio',
  'video',
  'link',
  'meta',
  'animate',
  'animateMotion',
  'animateTransform',
  'set',
];

/**
 * Strips dangerous SVG constructs before storage, transport, or rendering.
 * Keeps output compact and compatible across server, Share packages, and client.
 */
export function sanitizeDiagramSvg(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_SVG_LENGTH) {
    // Allow slightly larger raw input before stripping comments/whitespace if needed,
    // but reject genuinely bloated payloads.
    if (!trimmed || trimmed.length > MAX_SVG_LENGTH * 2) return '';
  }

  const startIdx = trimmed.search(/<svg[\s>]/i);
  const endIdx = trimmed.toLowerCase().lastIndexOf('</svg>');
  if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) {
    return '';
  }

  let svg = trimmed.slice(startIdx, endIdx + 6);

  // Remove XML comments & CDATA wrappers
  svg = svg.replace(/<!--[\s\S]*?-->/g, '').replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '');

  // Strip dangerous tags (both paired and self-closing)
  for (const tag of DANGEROUS_SVG_TAGS) {
    const pairedRegex = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, 'gi');
    const selfClosingRegex = new RegExp(`<${tag}\\b[^>]*\\/?>`, 'gi');
    svg = svg.replace(pairedRegex, '').replace(selfClosingRegex, '');
  }

  // Strip inline event handlers (onload=, onclick=, etc.) and href/xlink:href attributes
  svg = svg
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s(?:xlink:)?href\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript\s*:/gi, '')
    .replace(/vbscript\s*:/gi, '')
    .replace(/data\s*:\s*text\/html/gi, '');

  // Ensure root <svg> has a viewBox so it scales cleanly on mobile/WebView
  if (!/\bviewBox\s*=/i.test(svg.slice(0, svg.indexOf('>') + 1))) {
    svg = svg.replace(/^<svg\b/i, '<svg viewBox="0 0 400 240"');
  }

  svg = svg.replace(/\s{2,}/g, ' ').trim();
  if (svg.length > MAX_SVG_LENGTH) {
    return '';
  }

  return svg;
}

/**
 * Strips any leaked <svg>...</svg> markup from plain text fields (question, passage, options, explanation)
 * so raw XML/SVG code is never rendered as plain text to the user.
 */
export function stripInlineSvgMarkup(raw: string): {
  cleanText: string;
  extractedSvg: string;
} {
  if (!raw || typeof raw !== 'string') {
    return { cleanText: '', extractedSvg: '' };
  }

  if (!/<\/?svg\b/i.test(raw)) {
    return { cleanText: raw.trim(), extractedSvg: '' };
  }

  let extractedSvg = '';
  const svgPairRegex = /<svg\b[^>]*>[\s\S]*?<\/svg>/gi;
  const matches = raw.match(svgPairRegex);
  if (matches && matches.length > 0) {
    for (const candidate of matches) {
      const sanitized = sanitizeDiagramSvg(candidate);
      if (sanitized && !extractedSvg) {
        extractedSvg = sanitized;
      }
    }
  }

  const cleanText = raw
    .replace(svgPairRegex, ' ')
    .replace(/<\/?svg\b[^>]*>/gi, ' ')
    .replace(/\s+([,.;!?])/g, '$1')
    .replace(/:\s+([A-Z])/g, '. $1')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { cleanText, extractedSvg };
}

/**
 * Rejects low-effort "text-only inside a single border box" SVGs.
 * A real visual diagram must contain multiple geometric/structural elements
 * (axes, lines, paths, curves, nodes, or multi-cell table grids).
 */
export function hasMeaningfulVisualGeometry(svg: string): boolean {
  if (!svg || typeof svg !== 'string') return false;

  const rectCount = (svg.match(/<rect\b/gi) || []).length;
  const lineCount = (svg.match(/<line\b/gi) || []).length;
  const pathCount = (svg.match(/<path\b/gi) || []).length;
  const circleCount = (svg.match(/<circle\b/gi) || []).length;
  const ellipseCount = (svg.match(/<ellipse\b/gi) || []).length;
  const polygonCount = (svg.match(/<polygon\b/gi) || []).length;
  const polylineCount = (svg.match(/<polyline\b/gi) || []).length;

  const nonRectShapes =
    lineCount + pathCount + circleCount + ellipseCount + polygonCount + polylineCount;

  // Reject single-box or two-box plain text wrappers with zero lines/paths/curves/shapes
  if (nonRectShapes === 0 && rectCount <= 2) {
    return false;
  }

  // Require at least 2 real visual elements total
  if (nonRectShapes + Math.max(0, rectCount - 1) < 2) {
    return false;
  }

  return true;
}
