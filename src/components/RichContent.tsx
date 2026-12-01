import React, { useMemo } from 'react';
import {
  ARABIC_CHAR_REGEX,
  detectDominantDirection,
  parseRichContentTokens,
} from '../utils/mathAndText';
import { QuestionDiagram } from './QuestionDiagram';

interface RichContentProps {
  text?: string;
  inline?: boolean;
  disableZoom?: boolean;
  className?: string;
  forcedDir?: 'rtl' | 'ltr' | 'auto';
  existingDiagramSvg?: string;
}

function hasBalancedDelimiters(str: string, openCh: string, closeCh: string): boolean {
  let depth = 0;
  for (let i = 0; i < str.length; i++) {
    if (str[i] === openCh) depth += 1;
    else if (str[i] === closeCh) {
      depth -= 1;
      if (depth < 0) return false;
    }
  }
  return depth === 0;
}

function renderLatinIsolatedChunk(text: string, keyPrefix: number): React.ReactNode {
  if (!/[A-Za-z]/.test(text)) {
    return <React.Fragment key={keyPrefix}>{text}</React.Fragment>;
  }

  // Separate outer leading/trailing whitespace & Arabic punctuation so Arabic sentences keep their stops cleanly
  const match = text.match(/^([\s.,:;!?،؛؟\-–—]*)([\s\S]*?)(\s*)$/);
  if (!match) {
    return (
      <bdi key={keyPrefix} dir="ltr" className="bidi-isolate-ltr">
        {text}
      </bdi>
    );
  }

  let leading = match[1];
  let core = match[2];
  let trailing = match[3];

  // If core has an unmatched leading '(' / '[' or unmatched trailing ')' / ']',
  // peel it outside <bdi dir="ltr"> so it pairs cleanly with its counterpart across tokens.
  while (core.startsWith('(') && !hasBalancedDelimiters(core, '(', ')')) {
    leading += '(';
    core = core.slice(1);
  }
  while (core.startsWith('[') && !hasBalancedDelimiters(core, '[', ']')) {
    leading += '[';
    core = core.slice(1);
  }
  while (core.endsWith(')') && !hasBalancedDelimiters(core, '(', ')')) {
    trailing = `)${trailing}`;
    core = core.slice(0, -1);
  }
  while (core.endsWith(']') && !hasBalancedDelimiters(core, '[', ']')) {
    trailing = `]${trailing}`;
    core = core.slice(0, -1);
  }

  if (!/[A-Za-z]/.test(core)) {
    return <React.Fragment key={keyPrefix}>{text}</React.Fragment>;
  }

  return (
    <React.Fragment key={keyPrefix}>
      {leading}
      <bdi dir="ltr" className="bidi-isolate-ltr">
        {core}
      </bdi>
      {trailing}
    </React.Fragment>
  );
}

export function RichContent({
  text,
  inline = false,
  disableZoom = false,
  className = '',
  forcedDir = 'auto',
  existingDiagramSvg,
}: RichContentProps) {
  const safeText = typeof text === 'string' ? text : '';
  const tokens = useMemo(() => parseRichContentTokens(safeText), [safeText]);

  const resolvedDir = useMemo(() => {
    if (forcedDir === 'rtl' || forcedDir === 'ltr') return forcedDir;
    return detectDominantDirection(safeText);
  }, [forcedDir, safeText]);

  const hasArabic = useMemo(() => ARABIC_CHAR_REGEX.test(safeText), [safeText]);

  if (!safeText) {
    return null;
  }

  const renderedTokens = tokens.map((token, idx) => {
    const prevToken = idx > 0 ? tokens[idx - 1] : undefined;
    const nextToken = idx < tokens.length - 1 ? tokens[idx + 1] : undefined;

    if (token.kind === 'math') {
      if (token.katexHtml) {
        const useDisplay = Boolean(token.displayMode && !inline);
        return (
          <span
            key={idx}
            dir="ltr"
            className={useDisplay ? 'katex-display-wrap' : 'katex-inline-wrap'}
            dangerouslySetInnerHTML={{ __html: token.katexHtml }}
          />
        );
      }

      const matchesExistingDiagram =
        Boolean(existingDiagramSvg) &&
        Boolean(token.fallbackSvg) &&
        existingDiagramSvg === token.fallbackSvg;

      if (token.fallbackSvg && !matchesExistingDiagram) {
        return (
          <span key={idx} className={inline ? 'inline-block w-full align-middle' : 'block my-2'}>
            <span
              dir="ltr"
              className="font-mono text-[0.92em] px-1 py-0.5 rounded bg-[var(--bg-surface-subtle)] border border-[var(--border-hairline)]"
            >
              {token.readableFallback}
            </span>
            <QuestionDiagram
              svg={token.fallbackSvg}
              variant="inline"
              disableZoom={Boolean(disableZoom || inline)}
            />
          </span>
        );
      }

      return (
        <span
          key={idx}
          dir="ltr"
          className="font-mono text-[0.92em] px-1 py-0.5 rounded bg-[var(--bg-surface-subtle)] border border-[var(--border-hairline)]"
        >
          {token.readableFallback}
        </span>
      );
    }

    if (token.kind === 'arabic') {
      const needsMarginLeft =
        prevToken?.kind === 'text' && /[A-Za-z0-9(\[{]\s*$/.test(prevToken.text);
      const needsMarginRight =
        nextToken?.kind === 'text' && /^\s*[A-Za-z0-9(\[{]/.test(nextToken.text);

      const arabicClasses = [
        'font-arabic',
        needsMarginLeft ? 'ms-[0.08em]' : '',
        needsMarginRight ? 'me-[0.08em]' : '',
      ]
        .filter(Boolean)
        .join(' ');

      return (
        <bdi key={idx} dir="rtl" lang="ar" className={arabicClasses}>
          {token.text}
        </bdi>
      );
    }

    if (token.kind === 'javanese') {
      return (
        <span key={idx} lang="jv-Java" className="font-javanese">
          {token.text}
        </span>
      );
    }

    if (resolvedDir === 'rtl' && /[A-Za-z]/.test(token.text)) {
      return renderLatinIsolatedChunk(token.text, idx);
    }

    return <React.Fragment key={idx}>{token.text}</React.Fragment>;
  });

  const combinedClass = [hasArabic ? 'bidi-isolate' : '', className]
    .filter(Boolean)
    .join(' ');

  if (inline) {
    return (
      <span dir={resolvedDir} className={combinedClass || undefined}>
        {renderedTokens}
      </span>
    );
  }

  return (
    <div dir={resolvedDir} className={combinedClass || undefined}>
      {renderedTokens}
    </div>
  );
}
