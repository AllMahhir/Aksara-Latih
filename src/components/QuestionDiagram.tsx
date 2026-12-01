import React, { useEffect, useMemo, useState } from 'react';
import { Maximize2, X } from 'lucide-react';
import { sanitizeDiagramSvg } from '../utils/svgSanitizer';

interface QuestionDiagramProps {
  svg?: string;
  caption?: string;
  variant?: 'default' | 'inline';
  disableZoom?: boolean;
}

const ALLOWED_SVG_TAGS = new Set([
  'svg',
  'g',
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'text',
  'tspan',
  'defs',
  'marker',
  'lineargradient',
  'radialgradient',
  'stop',
  'title',
]);

const SVG_ATTR_TO_REACT_PROP: Record<string, string> = {
  viewbox: 'viewBox',
  xmlns: 'xmlns',
  d: 'd',
  x: 'x',
  y: 'y',
  x1: 'x1',
  y1: 'y1',
  x2: 'x2',
  y2: 'y2',
  cx: 'cx',
  cy: 'cy',
  r: 'r',
  rx: 'rx',
  ry: 'ry',
  width: 'width',
  height: 'height',
  dx: 'dx',
  dy: 'dy',
  points: 'points',
  fill: 'fill',
  'fill-opacity': 'fillOpacity',
  'fill-rule': 'fillRule',
  stroke: 'stroke',
  'stroke-width': 'strokeWidth',
  'stroke-linecap': 'strokeLinecap',
  'stroke-linejoin': 'strokeLinejoin',
  'stroke-dasharray': 'strokeDasharray',
  'stroke-opacity': 'strokeOpacity',
  opacity: 'opacity',
  'text-anchor': 'textAnchor',
  'dominant-baseline': 'dominantBaseline',
  'font-size': 'fontSize',
  'font-weight': 'fontWeight',
  'font-family': 'fontFamily',
  'font-style': 'fontStyle',
  'letter-spacing': 'letterSpacing',
  transform: 'transform',
  id: 'id',
  refx: 'refX',
  refy: 'refY',
  markerwidth: 'markerWidth',
  markerheight: 'markerHeight',
  markerunits: 'markerUnits',
  orient: 'orient',
  offset: 'offset',
  'stop-color': 'stopColor',
  'stop-opacity': 'stopOpacity',
  gradientunits: 'gradientUnits',
  'marker-end': 'markerEnd',
  'marker-start': 'markerStart',
  'marker-mid': 'markerMid',
  preserveaspectratio: 'preserveAspectRatio',
};

function sanitizeAttrValue(attrName: string, rawValue: string): string | null {
  const val = rawValue.trim();
  const lower = val.toLowerCase();
  if (lower.includes('javascript:') || lower.includes('vbscript:') || lower.includes('data:')) {
    return null;
  }
  if (lower.includes('url(') && !/^url\(\s*#[A-Za-z0-9_-]+\s*\)$/i.test(val)) {
    return null;
  }
  if (attrName === 'font-family') {
    if (/Noto\s+Naskh\s+Arabic/i.test(val)) {
      return '"Noto Naskh Arabic", "Plus Jakarta Sans", serif';
    }
    if (/Noto\s+Sans\s+Javanese/i.test(val)) {
      return '"Noto Sans Javanese", "Plus Jakarta Sans", sans-serif';
    }
    if (/IBM\s+Plex\s+Mono|monospace/i.test(val)) {
      return '"IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
    }
    if (/serif/i.test(val) && !/sans-serif/i.test(val)) {
      return 'Georgia, Cambria, "Times New Roman", serif';
    }
    return '"Plus Jakarta Sans", sans-serif';
  }
  return val;
}

function buildReactSvgElement(
  node: Element,
  key: string | number,
  isRootSvg = false
): React.ReactElement | null {
  const tagLower = node.tagName.toLowerCase();
  if (!ALLOWED_SVG_TAGS.has(tagLower)) {
    return null;
  }

  // Normalize SVG gradient camelCase tag names for React DOM
  const reactTag =
    tagLower === 'lineargradient'
      ? 'linearGradient'
      : tagLower === 'radialgradient'
        ? 'radialGradient'
        : tagLower;

  const props: Record<string, unknown> = { key };

  for (const attr of Array.from(node.attributes)) {
    const attrLower = attr.name.toLowerCase();
    const reactProp = SVG_ATTR_TO_REACT_PROP[attrLower];
    if (!reactProp) continue;

    if (isRootSvg && (attrLower === 'width' || attrLower === 'height')) {
      continue; // Controlled responsively via className
    }

    const safeVal = sanitizeAttrValue(attrLower, attr.value);
    if (safeVal !== null) {
      props[reactProp] = safeVal;
    }
  }

  if (isRootSvg) {
    if (!props.viewBox) {
      props.viewBox = '0 0 480 280';
    }
    props.className = 'w-full h-auto max-h-[300px] sm:max-h-[340px] select-none overflow-visible';
    props.role = 'img';
  }

  const children: React.ReactNode[] = [];
  let childIdx = 0;
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      const txt = child.textContent;
      if (txt && txt.trim()) {
        children.push(txt);
      }
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      const renderedChild = buildReactSvgElement(child as Element, `${key}-${childIdx++}`);
      if (renderedChild) {
        children.push(renderedChild);
      }
    }
  }

  return React.createElement(reactTag, props, children.length > 0 ? children : undefined);
}

export function QuestionDiagram({
  svg,
  caption,
  variant = 'default',
  disableZoom = false,
}: QuestionDiagramProps) {
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    if (!zoomed) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setZoomed(false);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [zoomed]);

  const parsedElement = useMemo(() => {
    const cleaned = sanitizeDiagramSvg(svg);
    if (!cleaned || typeof DOMParser === 'undefined') return null;

    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(cleaned, 'image/svg+xml');
      const parserError = doc.querySelector('parsererror');
      if (parserError) return null;
      const root = doc.documentElement;
      if (!root || root.tagName.toLowerCase() !== 'svg') return null;
      return buildReactSvgElement(root, 'root-svg', true);
    } catch {
      return null;
    }
  }, [svg]);

  if (!parsedElement) return null;

  if (variant === 'inline') {
    return (
      <span className="mt-2 block w-full max-w-[400px] overflow-x-auto rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-slate-900 shadow-xs">
        <span className="block w-full">{parsedElement}</span>
        {caption && (
          <span className="mt-1 block text-center text-[11px] font-normal text-slate-600">
            {caption}
          </span>
        )}
      </span>
    );
  }

  return (
    <>
      <figure className="mt-4 overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-3 sm:p-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
            Ilustrasi / Diagram Soal
          </span>
          {!disableZoom && (
            <button
              type="button"
              onClick={() => setZoomed(true)}
              className="inline-flex items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--accent-border)] hover:text-[var(--text-primary)] no-print"
            >
              <Maximize2 className="h-3 w-3" aria-hidden="true" />
              <span>Perbesar</span>
            </button>
          )}
        </div>

        {/* Always render diagrams on crisp light canvas so dark ink lines/labels remain legible in dark & light themes */}
        <div className="mx-auto flex w-full max-w-[540px] items-center justify-center overflow-x-auto rounded-xl border border-slate-200 bg-white px-4 py-3 text-slate-900 shadow-xs sm:px-5 sm:py-4">
          {parsedElement}
        </div>

        {caption && (
          <figcaption className="mt-2.5 text-center text-xs font-normal leading-relaxed text-[var(--text-secondary)]">
            {caption}
          </figcaption>
        )}
      </figure>

      {/* Zoom Lightbox Modal */}
      {zoomed && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Perbesar ilustrasi soal"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-xs no-print"
          onClick={() => setZoomed(false)}
        >
          <div
            className="w-full max-w-3xl rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between gap-3">
              <p className="text-sm font-semibold text-[var(--text-primary)]">
                Ilustrasi / Diagram Soal
              </p>
              <button
                type="button"
                onClick={() => setZoomed(false)}
                aria-label="Tutup pratinjau gambar"
                className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="flex items-center justify-center rounded-xl border border-slate-200 bg-white p-3 text-slate-900 sm:p-5">
              <div className="w-full max-w-[680px]">{parsedElement}</div>
            </div>
            {caption && (
              <p className="mt-3 text-center text-xs leading-relaxed text-[var(--text-secondary)]">
                {caption}
              </p>
            )}
          </div>
        </div>
      )}
    </>
  );
}
