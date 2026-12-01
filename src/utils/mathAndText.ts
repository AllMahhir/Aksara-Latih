import katex from 'katex';
import type { LanguageMode, QuestionItem } from '../types/quiz.ts';
import { hasMeaningfulVisualGeometry, sanitizeDiagramSvg } from './svgSanitizer.ts';

export const ALLOWED_LANGUAGE_MODES: readonly LanguageMode[] = [
  'otomatis',
  'id',
  'en_id',
  'jv_mix',
  'jv_latin',
  'jv_aksara',
  'ar_full',
  'ar_id',
  'ar_mix',
] as const;

export function normalizeLanguageMode(raw: unknown): LanguageMode {
  const val = String(raw ?? '').trim() as LanguageMode;
  if (val === 'ar_id') return 'ar_mix';
  return (ALLOWED_LANGUAGE_MODES as readonly string[]).includes(val) ? val : 'id';
}

export const ARABIC_CHAR_REGEX =
  /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const ARABIC_COMBINING_MARKS_REGEX =
  /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/g;
export const ARABIC_RUN_REGEX =
  /([\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF][\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF\u200C\u200D\s\u060C\u061B\u061F\u0640\u064B-\u065F\u0670\u06D6-\u06ED0-9\u0660-\u0669.,:;!?()[\]{}«»"'\-–—]*)/g;
export const JAVANESE_CHAR_REGEX = /[\uA980-\uA9DF]/;
export const JAVANESE_RUN_REGEX =
  /([\uA980-\uA9DF\u200C\u200D]+(?:\s+[\uA980-\uA9DF\u200C\u200D]+)*)/g;

export function containsArabic(text: string): boolean {
  return Boolean(text && ARABIC_CHAR_REGEX.test(text));
}

export function containsJavanese(text: string): boolean {
  return Boolean(text && JAVANESE_CHAR_REGEX.test(text));
}

/**
 * Determines whether a paragraph or container should render primarily RTL or LTR.
 * Counts base Arabic letters (excluding tashkeel diacritics) outside LaTeX delimiters
 * so harakat density does not skew mixed Indonesian-Arabic prose into broken RTL.
 */
export function detectDominantDirection(text: string): 'rtl' | 'ltr' {
  if (!text || !ARABIC_CHAR_REGEX.test(text)) return 'ltr';
  const withoutLatex = text.replace(/\$\$[\s\S]*?\$\$|\$(?:[^$\n]|\n(?!\s*\n))+?\$/g, ' ');
  const withoutTashkeel = withoutLatex.replace(ARABIC_COMBINING_MARKS_REGEX, '');
  const arabicMatches = withoutTashkeel.match(
    /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/g
  );
  const latinMatches = withoutTashkeel.match(/[A-Za-z\uA980-\uA9DF]/g);
  const arCount = arabicMatches ? arabicMatches.length : 0;
  const latCount = latinMatches ? latinMatches.length : 0;
  if (arCount === 0) return 'ltr';
  if (latCount === 0) return 'rtl';

  // If the sentence clearly begins with Indonesian/Latin prose words (e.g. "Perhatikan kalimat berikut: ...", "Lafaz ... artinya"),
  // keep the paragraph container LTR and isolate Arabic spans via <bdi dir="rtl">.
  const trimmedLead = withoutTashkeel.replace(
    /^[\s0-9\u0660-\u0669.,:;!?()[\]{}"'«»\-–—﴿﴾•]+/,
    ''
  );
  if (/^[A-Za-z]{2,}/.test(trimmedLead)) {
    return 'ltr';
  }

  // If Arabic strongly leads or starts the block cleanly (e.g. Arabic sentence with short parenthetical note)
  const firstStrongMatch = withoutTashkeel.match(
    /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFFA-Za-z]/
  );
  if (firstStrongMatch && ARABIC_CHAR_REGEX.test(firstStrongMatch[0]) && arCount >= latCount * 0.85) {
    return 'rtl';
  }
  return arCount > latCount * 1.25 ? 'rtl' : 'ltr';
}

const SUPERSCRIPT_MAP: Record<string, string> = {
  '0': '⁰',
  '1': '¹',
  '2': '²',
  '3': '³',
  '4': '⁴',
  '5': '⁵',
  '6': '⁶',
  '7': '⁷',
  '8': '⁸',
  '9': '⁹',
  '+': '⁺',
  '-': '⁻',
  '=': '⁼',
  '(': '⁽',
  ')': '⁾',
  n: 'ⁿ',
  i: 'ⁱ',
};

const SUBSCRIPT_MAP: Record<string, string> = {
  '0': '₀',
  '1': '₁',
  '2': '₂',
  '3': '₃',
  '4': '₄',
  '5': '₅',
  '6': '₆',
  '7': '₇',
  '8': '₈',
  '9': '₉',
  '+': '₊',
  '-': '₋',
  '=': '₌',
  '(': '₍',
  ')': '₎',
  a: 'ₐ',
  e: 'ₑ',
  h: 'ₕ',
  i: 'ᵢ',
  k: 'ₖ',
  l: 'ₗ',
  m: 'ₘ',
  n: 'ₙ',
  o: 'ₒ',
  p: 'ₚ',
  r: 'ᵣ',
  s: 'ₛ',
  t: 'ₜ',
  u: 'ᵤ',
  v: 'ᵥ',
  x: 'ₓ',
};

const REVERSE_SUPERSCRIPT_MAP: Record<string, string> = Object.fromEntries(
  Object.entries(SUPERSCRIPT_MAP).map(([k, v]) => [v, k])
);
const REVERSE_SUBSCRIPT_MAP: Record<string, string> = Object.fromEntries(
  Object.entries(SUBSCRIPT_MAP).map(([k, v]) => [v, k])
);

export function toUnicodeSuperscript(raw: string): string | null {
  const chars = Array.from(raw);
  if (chars.length === 0) return null;
  const mapped: string[] = [];
  for (const ch of chars) {
    const sub = SUPERSCRIPT_MAP[ch];
    if (!sub) return null;
    mapped.push(sub);
  }
  return mapped.join('');
}

export function toUnicodeSubscript(raw: string): string | null {
  const chars = Array.from(raw);
  if (chars.length === 0) return null;
  const mapped: string[] = [];
  for (const ch of chars) {
    const sub = SUBSCRIPT_MAP[ch];
    if (!sub) return null;
    mapped.push(sub);
  }
  return mapped.join('');
}

/**
 * Repairs invalid backslash escapes in raw JSON strings emitted by LLMs (e.g. `\sqrt`, `\frac`, `\theta`)
 * before calling JSON.parse so LaTeX formulas, Arabic, Javanese, and quotes never break JSON parsing.
 */
export function repairJsonBackslashesBeforeParse(rawJson: string): string {
  let out = '';
  let inString = false;
  let i = 0;

  const isHex = (ch: string) => /[0-9a-fA-F]/.test(ch);

  while (i < rawJson.length) {
    const ch = rawJson[i];

    if (!inString) {
      if (ch === '"') {
        inString = true;
      }
      out += ch;
      i += 1;
      continue;
    }

    if (ch === '"') {
      inString = false;
      out += ch;
      i += 1;
      continue;
    }

    if (ch === '\\') {
      const next = rawJson[i + 1];
      if (next === undefined) {
        out += '\\\\';
        i += 1;
        continue;
      }

      // Already properly escaped quote, backslash, or slash
      if (next === '"' || next === '\\' || next === '/') {
        out += '\\' + next;
        i += 2;
        continue;
      }

      // Valid \uXXXX unicode escape
      if (next === 'u') {
        const hex = rawJson.slice(i + 2, i + 6);
        if (hex.length === 4 && Array.from(hex).every(isHex)) {
          out += '\\u' + hex;
          i += 6;
          continue;
        }
        // Invalid \u escape (e.g. \upsilon)
        out += '\\\\u';
        i += 2;
        continue;
      }

      const tail = rawJson.slice(i + 1, i + 16);
      // \f (formfeed) and \b (backspace) followed by letters are almost certainly \frac, \forall, \beta, \binom, \bar
      if ((next === 'f' || next === 'b') && /^[fb][a-zA-Z]/.test(tail)) {
        out += '\\\\' + next;
        i += 2;
        continue;
      }

      // Unambiguous LaTeX commands starting with t, r, n
      if (
        next === 't' &&
        /^(?:theta|times|tau|tfrac|tilde|triangle|top|to(?=[\s{\\$])|text(?=[\s{])|tan(?=[\s{(]))/.test(
          tail
        )
      ) {
        out += '\\\\t';
        i += 2;
        continue;
      }

      if (next === 'r' && /^(?:rightarrow|Rightarrow|right\b|rho\b)/.test(tail)) {
        out += '\\\\r';
        i += 2;
        continue;
      }

      if (next === 'n' && /^(?:neq\b|ne\b|nabla\b|nu(?=[\s{^_])|newline\b|not(?=[\s=]))/.test(tail)) {
        out += '\\\\n';
        i += 2;
        continue;
      }

      if (next === 'b' || next === 'f' || next === 'n' || next === 'r' || next === 't') {
        out += '\\' + next;
        i += 2;
        continue;
      }

      // Any other backslash escape (\s, \c, \a, \p, \d, \v, \i, \l, \m, \o, \{, \}, etc.) is invalid JSON -> double-escape
      out += '\\\\' + next;
      i += 2;
      continue;
    }

    // Raw unescaped control characters inside strings
    const code = ch.charCodeAt(0);
    if (code < 0x20) {
      if (ch === '\n') out += '\\n';
      else if (ch === '\r') out += '\\r';
      else if (ch === '\t') out += '\\t';
      else out += ' ';
      i += 1;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

/**
 * Restores LaTeX commands that may have been corrupted into ASCII control characters
 * (\f -> \frac, \x08 -> \beta, \r -> \right, \t -> \times/\theta) during JSON decoding.
 */
export function recoverCorruptedLatexControlChars(text: string): string {
  if (!text) return '';
  return text
    .replace(/\x0c(?=[a-zA-Z])/g, '\\f')
    .replace(/\x08(?=[a-zA-Z])/g, '\\b')
    .replace(/\r(?=(?:ight|ho|angle|Rightarrow))/g, '\\r')
    .replace(
      /\t(?=(?:heta|imes|au|frac|ilde|riangle|ext(?:\s|\{)|an(?:\s|\{|\()))/g,
      '\\t'
    );
}

function stripTrailingJsonCommas(text: string): string {
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (escaped) {
      out += ch;
      escaped = false;
      continue;
    }
    if (ch === '\\' && inString) {
      out += ch;
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      out += ch;
      continue;
    }
    if (!inString && ch === ',') {
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j])) j++;
      if (j < text.length && (text[j] === '}' || text[j] === ']')) {
        continue;
      }
    }
    out += ch;
  }
  return out;
}

function salvageTruncatedQuizJson(raw: string): Record<string, unknown> | null {
  const qKeyMatch = /"questions"\s*:\s*\[/.exec(raw);
  if (!qKeyMatch) return null;

  const arrStart = qKeyMatch.index + qKeyMatch[0].length;
  const questions: unknown[] = [];
  let inString = false;
  let escaped = false;
  let depth = 0;
  let objStart = -1;

  for (let i = arrStart; i < raw.length; i++) {
    const ch = raw[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\' && inString) {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;

    if (ch === '{') {
      if (depth === 0) objStart = i;
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0 && objStart !== -1) {
        const chunk = raw.slice(objStart, i + 1);
        try {
          questions.push(JSON.parse(stripTrailingJsonCommas(repairJsonBackslashesBeforeParse(chunk))));
        } catch {
          try {
            questions.push(JSON.parse(chunk));
          } catch {
            // Skip malformed trailing object cleanly
          }
        }
        objStart = -1;
      } else if (depth < 0) {
        break;
      }
    } else if (ch === ']' && depth === 0) {
      break;
    }
  }

  if (questions.length === 0) return null;

  const titleMatch = raw.match(/"title"\s*:\s*"((?:\\.|[^"\\])*)"/);
  const summaryMatch = raw.match(/"topicSummary"\s*:\s*"((?:\\.|[^"\\])*)"/);
  const decodeStr = (m: RegExpMatchArray | null, fallback: string) => {
    if (!m) return fallback;
    try {
      return JSON.parse(`"${m[1]}"`) as string;
    } catch {
      return m[1] || fallback;
    }
  };

  return {
    title: decodeStr(titleMatch, 'Paket Latihan Soal'),
    topicSummary: decodeStr(summaryMatch, 'Paket soal terstruktur berdasarkan materi.'),
    questions,
  };
}

/**
 * Safely parses JSON returned by Gemini even when single-escaped LaTeX backslashes,
 * trailing commas, truncated tails, or Unicode scripts (Arabic, harakat, Aksara Jawa) appear.
 */
export function safeParseAiJson<T = unknown>(rawText: string): T {
  let cleaned = rawText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  if (!cleaned.startsWith('{')) {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      cleaned = cleaned.slice(firstBrace, lastBrace + 1);
    } else if (firstBrace !== -1) {
      cleaned = cleaned.slice(firstBrace);
    }
  }

  const repairedJson = stripTrailingJsonCommas(repairJsonBackslashesBeforeParse(cleaned));
  try {
    return JSON.parse(repairedJson) as T;
  } catch {
    try {
      return JSON.parse(stripTrailingJsonCommas(cleaned)) as T;
    } catch (parseErr) {
      const salvaged = salvageTruncatedQuizJson(cleaned);
      if (salvaged) {
        return salvaged as T;
      }
      throw parseErr;
    }
  }
}

const COMMON_CHEMICAL_FORMULAS = new Set([
  'H2O',
  'CO2',
  'CO',
  'O2',
  'O3',
  'N2',
  'H2',
  'Cl2',
  'Br2',
  'I2',
  'F2',
  'SO2',
  'SO3',
  'NO2',
  'N2O',
  'N2O4',
  'N2O5',
  'NH3',
  'CH4',
  'C2H2',
  'C2H4',
  'C2H6',
  'C3H8',
  'C4H10',
  'C2H5OH',
  'C6H12O6',
  'C12H22O11',
  'H2SO4',
  'H2SO3',
  'HNO3',
  'HNO2',
  'HClO4',
  'H3PO4',
  'H2CO3',
  'CH3COOH',
  'Na2CO3',
  'NaHCO3',
  'CaCO3',
  'CaCl2',
  'MgCl2',
  'AlCl3',
  'Fe2O3',
  'Fe3O4',
  'Al2O3',
  'CuSO4',
  'BaSO4',
  'Na2SO4',
  'K2SO4',
  'KMnO4',
  'K2Cr2O7',
  'MgSO4',
  'ZnSO4',
  'AgNO3',
  'Pb(NO3)2',
  'Ca(OH)2',
  'Mg(OH)2',
  'Al(OH)3',
  'Fe(OH)3',
  'Ba(OH)2',
  'Na2O',
  'K2O',
  'CaO',
  'P4O10',
  'SiO2',
  'H2O2',
  'FeCl2',
  'FeCl3',
  'CuCl2',
  'BaCl2',
  'Al2(SO4)3',
  'NH4Cl',
  'NH4NO3',
  'K2CO3',
  'Li2O',
  'PCl3',
  'PCl5',
  'SF6',
  'CH3OH',
  'CH3Cl',
  'C6H6',
  'C7H8',
  'C3H6',
  'C4H8',
  'C5H10',
  'C5H12',
  'C6H14',
  'C7H16',
  'C8H18',
]);

function formatChemicalTokenUnicode(token: string): string {
  return token.replace(/([A-Za-z)])(\d+)/g, (_m, prefix: string, digits: string) => {
    const sub = toUnicodeSubscript(digits);
    return sub ? `${prefix}${sub}` : `${prefix}${digits}`;
  });
}

function splitExistingMathSegments(
  input: string
): Array<{ type: 'text' | 'math'; raw: string; displayMode?: boolean }> {
  const result: Array<{ type: 'text' | 'math'; raw: string; displayMode?: boolean }> = [];
  // Match $$...$$, \[...\], \(...\), or inline $...$ (allowing single line-wraps inside $...$)
  const mathRegex =
    /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|(?<!\\)\$((?:[^$\n]|\\\$|\n(?!\s*\n)){1,240}?)(?<!\\)\$/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = mathRegex.exec(input)) !== null) {
    // Guard against USD currency prose like "$100 dan $200" without breaking valid numeric/unit LaTeX like "$2$", "$0$", or "$0,2 mol$"
    if (match[4] !== undefined) {
      const inner = match[4];
      const hasMathSyntax = /[\\^_=+\-*/<>_{}]/.test(inner);
      const looksLikeCurrencyProse =
        !hasMathSyntax &&
        /^\s*\d[\d.,]*\s+[a-zA-Z]{2,}/.test(inner) &&
        (/\s$/.test(inner) ||
          /\b(?:dan|atau|ke|di|dari|untuk|dengan|pada|per|plus|minus|harga|biaya|senilai|sebesar|and|or|to|for|with|is|are)\b/i.test(
            inner
          ) ||
          inner.trim().split(/\s+/).length >= 3);
      const looksLikeMultilineProse =
        /\n/.test(inner) && !hasMathSyntax && inner.trim().length > 40;
      if (looksLikeCurrencyProse || looksLikeMultilineProse) {
        continue;
      }
    }

    if (match.index > lastIndex) {
      result.push({ type: 'text', raw: input.slice(lastIndex, match.index) });
    }

    if (match[1] !== undefined) {
      result.push({ type: 'math', raw: match[1].trim(), displayMode: true });
    } else if (match[2] !== undefined) {
      result.push({ type: 'math', raw: match[2].trim(), displayMode: true });
    } else if (match[3] !== undefined) {
      result.push({
        type: 'math',
        raw: match[3].replace(/\s*\n\s*/g, ' ').trim(),
        displayMode: false,
      });
    } else if (match[4] !== undefined) {
      result.push({
        type: 'math',
        raw: match[4].replace(/\s*\n\s*/g, ' ').trim(),
        displayMode: false,
      });
    }

    lastIndex = mathRegex.lastIndex;
  }

  if (lastIndex < input.length) {
    result.push({ type: 'text', raw: input.slice(lastIndex) });
  }

  return result;
}

const BARE_LATEX_COMMAND_REGEX =
  /\\(?:frac|dfrac|tfrac|sqrt|vec|overrightarrow|hat|bar|int|sum|prod|lim|text|mathrm|mathbf|Delta|delta|alpha|beta|gamma|theta|lambda|mu|pi|rho|sigma|Sigma|omega|Omega|phi|times|div|cdot|pm|mp|approx|leq?|geq?|neq?|rightarrow|leftarrow|leftrightarrow|Rightarrow|Leftrightarrow|infty|circ)\b/;

function consumeBalancedBraces(str: string, startPos: number): number {
  if (str[startPos] !== '{') return startPos;
  let depth = 0;
  for (let i = startPos; i < str.length; i++) {
    if (str[i] === '{' && str[i - 1] !== '\\') {
      depth += 1;
    } else if (str[i] === '}' && str[i - 1] !== '\\') {
      depth -= 1;
      if (depth === 0) {
        return i + 1;
      }
    }
  }
  return startPos;
}

function wrapBareLatexCommands(text: string): string {
  if (!BARE_LATEX_COMMAND_REGEX.test(text)) return text;

  let out = '';
  let i = 0;
  while (i < text.length) {
    if (text[i] === '\\') {
      const slice = text.slice(i);
      const cmdMatch = slice.match(
        /^\\(?:frac|dfrac|tfrac|sqrt|vec|overrightarrow|hat|bar|int|sum|prod|lim|text|mathrm|mathbf|Delta|delta|alpha|beta|gamma|theta|lambda|mu|pi|rho|sigma|Sigma|omega|Omega|phi|times|div|cdot|pm|mp|approx|leq?|geq?|neq?|rightarrow|leftarrow|leftrightarrow|Rightarrow|Leftrightarrow|infty|circ)\b/
      );
      if (cmdMatch) {
        let cursor = i + cmdMatch[0].length;
        const isDeltaCmd = cmdMatch[0] === '\\Delta' || cmdMatch[0] === '\\delta';

        // Consume chains of optional [deg], subscripts/superscripts, brace groups, or chained \text{...}/\mathrm{...}
        let progressed = true;
        while (progressed && cursor < text.length) {
          progressed = false;
          const wsMatch = text.slice(cursor).match(/^\s*/);
          const afterWs = cursor + (wsMatch ? wsMatch[0].length : 0);

          if (text[afterWs] === '[' && cmdMatch[0] === '\\sqrt') {
            const closeBracket = text.indexOf(']', afterWs);
            if (closeBracket !== -1 && closeBracket - afterWs <= 16) {
              cursor = closeBracket + 1;
              progressed = true;
              continue;
            }
          }

          if (text[afterWs] === '{') {
            const nextPos = consumeBalancedBraces(text, afterWs);
            if (nextPos > afterWs) {
              cursor = nextPos;
              progressed = true;
              continue;
            }
          }

          if (text[afterWs] === '_' || text[afterWs] === '^') {
            const argStart = afterWs + 1;
            const argWs = text.slice(argStart).match(/^\s*/)?.[0].length ?? 0;
            const target = argStart + argWs;
            if (text[target] === '{') {
              const nextPos = consumeBalancedBraces(text, target);
              if (nextPos > target) {
                cursor = nextPos;
                progressed = true;
                continue;
              }
            } else {
              const simpleExp = text.slice(target).match(/^-?[A-Za-z0-9+\-]+/);
              if (simpleExp) {
                cursor = target + simpleExp[0].length;
                progressed = true;
                continue;
              }
            }
          }

          // Allow chained \text{...} / \mathrm{...} inside bare formulas like \text{C}_3\text{H}_8
          if (
            (text[cursor] === '\\' || text[afterWs] === '\\') &&
            /^\\(?:text|mathrm|mathbf|circ)\b/.test(text.slice(afterWs))
          ) {
            const chainCmd = text.slice(afterWs).match(/^\\(?:text|mathrm|mathbf|circ)\b/)![0];
            cursor = afterWs + chainCmd.length;
            progressed = true;
            continue;
          }
        }

        // Combine \Delta + single variable symbol with subscript/superscript like "\Delta H_c" or "\Delta T"
        if (isDeltaCmd) {
          const deltaTail = text
            .slice(cursor)
            .match(/^\s+([A-Za-z](?:[_^](?:\{[^{}\n]{1,16}\}|[A-Za-z0-9]{1,3}))?)(?![A-Za-z0-9_])/);
          if (deltaTail) {
            cursor += deltaTail[0].length;
          }
        }

        const expr = text.slice(i, cursor).trim();
        out += `$${expr}$`;
        i = cursor;
        continue;
      }
    }

    out += text[i];
    i += 1;
  }

  return out;
}

/**
 * Automatically upgrades unambiguous raw formula notations in plain prose
 * (e.g. `3^4`, `x^2`, `H2O`, `sqrt(x)`, `m/s^2`, `k[A][B]^2`, `C_6H_{14}`) into clean LaTeX `$...$` or Unicode
 * WITHOUT altering any digits, signs, exponents, indices, units, or meaning.
 */
export function upgradeStrayFormulasInPlainSegment(text: string): string {
  if (!text) return '';
  let out = recoverCorruptedLatexControlChars(text);

  // Strip stray empty double-dollar artifacts left behind by corrupted delimiters (e.g. "$$)")
  out = out.replace(/\$\$(?!\d)/g, '');

  // 1. Bare LaTeX commands outside $...$ (including nested braces like \frac{\sqrt{2}}{2} and \text{C}_3\text{H}_8)
  out = wrapBareLatexCommands(out);

  // 2. sqrt(...) in plain prose -> $\sqrt{...}$
  out = out.replace(
    /(?<![A-Za-z0-9$\\])sqrt\(([^()\n]{1,80})\)/gi,
    (_m, inner: string) => `$\\sqrt{${inner.trim()}}$`
  );

  // Split again so newly wrapped $...$ segments won't be re-processed below
  const segments = splitExistingMathSegments(out);
  return segments
    .map((seg) => {
      if (seg.type === 'math') {
        return seg.displayMode ? `$$${seg.raw}$$` : `$${seg.raw}$`;
      }

      let t = seg.raw;

      // 3. Common physics/geometry units with caret exponents: m/s^2 -> m/s², cm^3 -> cm³, s^-1 -> s⁻¹
      t = t.replace(
        /\b((?:k?m|c?m|mm|km|s|kg|g|mol|L|N|J|W|Pa|Hz|A|V|K|C)(?:\/[A-Za-z]+)?)\^(-?\d+)\b/g,
        (full, unit: string, exp: string) => {
          const sup = toUnicodeSuperscript(exp);
          return sup ? `${unit}${sup}` : full;
        }
      );

      // 4. Chemical formulas like H2O, CO2, H2SO4, Ca(OH)2, C6H14 -> H₂O, CO₂, H₂SO₄, Ca(OH)₂, C₆H₁₄
      t = t.replace(
        /\b([A-Z][A-Za-z0-9()]{1,18})\b/g,
        (token) =>
          COMMON_CHEMICAL_FORMULAS.has(token) ||
          /^C\d{1,3}H\d{1,3}(?:O\d{1,3})?(?:N\d{1,2})?$/.test(token)
            ? formatChemicalTokenUnicode(token)
            : token
      );

      // 4b. Bare compound or braced LaTeX formulas outside $...$:
      // e.g. C_6H_{14}, C_nH_{2n+2}, H_2SO_4, Ca(OH)_2, CH_3COOH, SO_4^{2-}, x^{2n+1}, 10^{-5}, (a+b)^2, k[A][B]^2, k[H^+]^2
      t = t.replace(
        /(?<![$\\A-Za-z0-9_])((?:(?:[A-Za-z0-9]*(?:\[[A-Za-z0-9+\-^_{}]+\])+|\([^()\n]{1,32}\)|[A-Za-z0-9]+(?:\([A-Za-z0-9]+\))?)(?:_\{[^{}\n]{1,32}\}|_[0-9]+|_[a-zA-Z](?=[A-Z0-9^_{]|$)|\^\{[^{}\n]{1,32}\}|\^-?\d+|\^[a-zA-Z]|\^[+-](?![A-Za-z0-9])|\^\([^()\n]{1,24}\))+)+(?:[A-Z][A-Za-z0-9]*)?)(?![A-Za-z0-9_])/g,
        (match) => {
          // Protect programming snake_case identifiers like my_v_0, user_x_1, kode_soal_1
          if (/^[a-z]{2,}_/.test(match) && !/^log_/.test(match)) {
            return match;
          }
          const hasExplicitLatexSyntax = /[_^]\{|\^\(|\^|_[0-9]/.test(match);
          const isChainedChemSub = /^([A-Z][a-z]?_[a-z])+[A-Za-z0-9]*$/.test(match);
          if (!hasExplicitLatexSyntax && !isChainedChemSub) {
            return match;
          }
          const normalized = match.replace(/\^\(([^()\n]{1,24})\)/g, '^{$1}');
          return `$${normalized}$`;
        }
      );

      // Re-split so newly wrapped $...$ compound formulas are not double-wrapped by step 5
      return splitExistingMathSegments(t)
        .map((sub) => {
          if (sub.type === 'math') {
            return sub.displayMode ? `$$${sub.raw}$$` : `$${sub.raw}$`;
          }
          let p = sub.raw;

          // 5. Simple mathematical caret powers or variable subscripts in prose:
          // e.g. 3^4, x^2, H^+, OH^-, (a+b)^2, [B]^2, k[A][B]^2, k[H^+]^2, 10^-5, v_0, E_k -> wrapped in $...$ for KaTeX rendering
          p = p.replace(
            /(?<![$\\A-Za-z0-9_])([A-Za-z0-9]*(?:\[[A-Za-z0-9+\-^_{}]+\])+|\([^()\n]{1,32}\)|[A-Za-z0-9]+)\^(-?\d+|[a-zA-Z]|[+-](?![A-Za-z0-9])|\([^()\n]{1,24}\)|\{[^{}\n]{1,24}\})(?![A-Za-z0-9])/g,
            (_m, base: string, exp: string) => {
              const cleanExp =
                (exp.startsWith('(') && exp.endsWith(')')) ||
                (exp.startsWith('{') && exp.endsWith('}'))
                  ? exp.slice(1, -1)
                  : exp;
              const needsBraces = cleanExp.length > 1 || cleanExp.startsWith('-');
              return `$${base}^${needsBraces ? `{${cleanExp}}` : cleanExp}$`;
            }
          );

          p = p.replace(
            /(?<![$\\A-Za-z0-9_])([A-Za-z])_(\d{1,3}|[a-zA-Z]{1,3}|\{[^{}\n]{1,24}\})(?![A-Za-z0-9_])/g,
            (_m, base: string, subText: string) => {
              const cleanSub =
                subText.startsWith('{') && subText.endsWith('}')
                  ? subText.slice(1, -1)
                  : subText;
              const needsBraces = cleanSub.length > 1;
              return `$${base}_${needsBraces ? `{${cleanSub}}` : cleanSub}$`;
            }
          );

          return p;
        })
        .join('');
    })
    .join('');
}

export function normalizeFormulaRichText(raw: string): string {
  if (!raw || typeof raw !== 'string') return '';
  let recovered = recoverCorruptedLatexControlChars(raw);

  // Heal historical double-wrapped math corruption like "($ \Delta $H_c$$)" -> "($\Delta H_c$)"
  // and stray trailing double-dollar on single-dollar inline math like "$H_c$$" -> "$H_c$"
  recovered = recovered
    .replace(
      /(?<!\$)\$(?!\$)((?:[^$\n]|\n(?!\s*\n)){0,80}?\\(?:[a-zA-Z]+)(?:[^$\n]|\n(?!\s*\n)){0,40}?)\$([A-Za-z0-9_^{}()\\]+)\$\$(?![^$\n]*\$\$)/g,
      (_m, left: string, right: string) => {
        const cleanLeft = left.replace(/\s*\n\s*/g, ' ').trim();
        const cleanRight = right.trim();
        return `$${cleanLeft} ${cleanRight}$`;
      }
    )
    .replace(/(?<!\$)\$(?!\$)([^$\n]{1,120}?)\$\$(?!\d)/g, (_m, inner: string) => `$${inner}$`);

  const parts = splitExistingMathSegments(recovered);
  return parts
    .map((part) => {
      if (part.type === 'math') {
        const inner = recoverCorruptedLatexControlChars(part.raw);
        return part.displayMode ? `$$${inner}$$` : `$${inner}$`;
      }
      return upgradeStrayFormulasInPlainSegment(part.raw);
    })
    .join('');
}

/**
 * Bounded 1-pass LaTeX syntax repair that fixes common delimiter/symbol glitches
 * without modifying numeric values, operators, exponents, indices, or units.
 */
export function repairLatexSyntax(rawLatex: string): string {
  let s = recoverCorruptedLatexControlChars(rawLatex).trim();

  // Strip stray outer $ or $$
  s = s.replace(/^\${1,2}/, '').replace(/\${1,2}$/, '').trim();

  // Collapse over-escaped double backslashes before known letters (e.g. \\frac -> \frac)
  // while keeping line-breaks `\\ ` or `\\[` intact
  s = s.replace(/\\\\(?=[a-zA-Z])/g, '\\');

  // Convert Unicode operators/symbols inside LaTeX into standard KaTeX macros
  s = s
    .replace(/×/g, '\\times ')
    .replace(/÷/g, '\\div ')
    .replace(/≤/g, '\\le ')
    .replace(/≥/g, '\\ge ')
    .replace(/≠/g, '\\ne ')
    .replace(/≈/g, '\\approx ')
    .replace(/±/g, '\\pm ')
    .replace(/·/g, '\\cdot ')
    .replace(/°/g, '^\\circ ')
    .replace(/π/g, '\\pi ')
    .replace(/θ/g, '\\theta ')
    .replace(/α/g, '\\alpha ')
    .replace(/β/g, '\\beta ')
    .replace(/γ/g, '\\gamma ')
    .replace(/Δ/g, '\\Delta ')
    .replace(/Ω/g, '\\Omega ')
    .replace(/∞/g, '\\infty ')
    .replace(/→/g, '\\rightarrow ')
    .replace(/←/g, '\\leftarrow ')
    .replace(/↔/g, '\\leftrightarrow ');

  // Convert Unicode superscripts/subscripts inside LaTeX back into ^{...} / _{...}
  s = s
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻ⁿⁱ]+/g, (seq) => {
      const plain = Array.from(seq)
        .map((c) => REVERSE_SUPERSCRIPT_MAP[c] ?? c)
        .join('');
      return `^{${plain}}`;
    })
    .replace(/[₀₁₂₃₄₅₆₇₈₉]+/g, (seq) => {
      const plain = Array.from(seq)
        .map((c) => REVERSE_SUBSCRIPT_MAP[c] ?? c)
        .join('');
      return `_{${plain}}`;
    });

  // Fix sqrt(...) inside LaTeX -> \sqrt{...}
  s = s.replace(/(?<!\\)\bsqrt\(([^()]+)\)/gi, '\\sqrt{$1}');
  s = s.replace(/√\(([^()]+)\)/g, '\\sqrt{$1}');
  s = s.replace(/√([A-Za-z0-9]+)/g, '\\sqrt{$1}');

  // Ensure negative or multi-char exponents without braces are braced: 10^-5 -> 10^{-5}
  s = s.replace(/\^(-[A-Za-z0-9]+)/g, '^{$1}');
  s = s.replace(/_(-[A-Za-z0-9]+)/g, '_{$1}');

  // Escape unescaped % inside LaTeX
  s = s.replace(/(?<!\\)%/g, '\\%');

  // Balance mismatched braces within a small safe bound (1-2 braces)
  let openCount = 0;
  let closeCount = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '{' && s[i - 1] !== '\\') openCount += 1;
    else if (s[i] === '}' && s[i - 1] !== '\\') closeCount += 1;
  }
  const diff = openCount - closeCount;
  if (diff > 0 && diff <= 2) {
    s = s + '}'.repeat(diff);
  } else if (diff < 0 && diff >= -2) {
    for (let k = 0; k < Math.abs(diff); k++) {
      s = s.replace(/\}\s*$/, '');
    }
  }

  // Balance unmatched \left / \right delimiters
  const leftCount = (s.match(/\\left(?![a-zA-Z])/g) || []).length;
  const rightCount = (s.match(/\\right(?![a-zA-Z])/g) || []).length;
  if (leftCount === rightCount + 1) {
    s = `${s} \\right.`;
  } else if (rightCount === leftCount + 1) {
    s = `\\left. ${s}`;
  }

  return s.trim();
}

export interface KatexRenderResult {
  ok: boolean;
  html: string;
  latex: string;
  repaired: boolean;
}

export function tryRenderLatexWithKaTeX(
  rawLatex: string,
  displayMode = false
): KatexRenderResult {
  const initial = recoverCorruptedLatexControlChars(rawLatex)
    .trim()
    .replace(/^\${1,2}/, '')
    .replace(/\${1,2}$/, '')
    .trim();

  if (!initial) {
    return { ok: false, html: '', latex: initial, repaired: false };
  }

  const options = {
    displayMode,
    throwOnError: true,
    strict: 'ignore' as const,
    trust: false,
    output: 'htmlAndMathml' as const,
  };

  try {
    const html = katex.renderToString(initial, options);
    return { ok: true, html, latex: initial, repaired: false };
  } catch {
    const repairedLatex = repairLatexSyntax(initial);
    if (repairedLatex && repairedLatex !== initial) {
      try {
        const html = katex.renderToString(repairedLatex, options);
        return { ok: true, html, latex: repairedLatex, repaired: true };
      } catch {
        // Fall through to SVG / text fallback
      }
    }
    return { ok: false, html: '', latex: initial, repaired: false };
  }
}

/**
 * Converts a LaTeX or ASCII formula into clean, readable Unicode text
 * (e.g. `3⁴`, `H₂O`, `√(x)`, `(a)/(b)`) without dropping or altering values.
 */
export function formatReadableFormulaFallback(rawExpr: string): string {
  let s = recoverCorruptedLatexControlChars(rawExpr)
    .trim()
    .replace(/^\${1,2}/, '')
    .replace(/\${1,2}$/, '')
    .trim();

  if (!s) return '';

  // Unwrap \text{...}, \mathrm{...}, \mathbf{...}, \left / \right
  s = s
    .replace(/\\(?:text|mathrm|mathbf|mathit|operatorname)\{([^{}]*)\}/g, '$1')
    .replace(/\\left\s*/g, '')
    .replace(/\\right\s*/g, '')
    .replace(/\\vec\{([^{}]+)\}/g, '$1⃗')
    .replace(/\\overrightarrow\{([^{}]+)\}/g, '$1⃗')
    .replace(/\\hat\{([^{}]+)\}/g, '$1̂')
    .replace(/\\bar\{([^{}]+)\}/g, '$1̄');

  // Roots: \sqrt[n]{x} and \sqrt{x} (before fractions so \frac{\sqrt{2}}{2} -> √(2)/2)
  s = s
    .replace(/\\sqrt\[([^\]]+)\]\{([^{}]+)\}/g, (_m, deg: string, inner: string) => {
      const supDeg = toUnicodeSuperscript(deg.trim());
      return `${supDeg || deg.trim()}√(${inner.trim()})`;
    })
    .replace(/\\sqrt\{([^{}]+)\}/g, '√($1)')
    .replace(/\\sqrt\s+([^\s]+)/g, '√($1)');

  // Fractions: \frac{a}{b}, \dfrac{a}{b}, \tfrac{a}{b} (iteratively up to 3 passes for nested)
  for (let pass = 0; pass < 3; pass++) {
    const next = s.replace(
      /\\(?:d|t)?frac\{([^{}]+)\}\{([^{}]+)\}/g,
      (_m, num: string, den: string) => {
        const n = num.trim();
        const d = den.trim();
        const nSafe = /[+\-\s]/.test(n) ? `(${n})` : n;
        const dSafe = /[+\-\s]/.test(d) ? `(${d})` : d;
        return `${nSafe}/${dSafe}`;
      }
    );
    if (next === s) break;
    s = next;
  }

  // Common LaTeX symbols & operators
  s = s
    .replace(/\\times\b/g, '×')
    .replace(/\\div\b/g, '÷')
    .replace(/\\cdot\b/g, '·')
    .replace(/\\pm\b/g, '±')
    .replace(/\\mp\b/g, '∓')
    .replace(/\\leq?\b/g, '≤')
    .replace(/\\geq?\b/g, '≥')
    .replace(/\\neq?\b/g, '≠')
    .replace(/\\approx\b/g, '≈')
    .replace(/\\equiv\b/g, '≡')
    .replace(/\\propto\b/g, '∝')
    .replace(/\\infty\b/g, '∞')
    .replace(/\\int\b/g, '∫')
    .replace(/\\sum\b/g, '∑')
    .replace(/\\prod\b/g, '∏')
    .replace(/\\partial\b/g, '∂')
    .replace(/\\nabla\b/g, '∇')
    .replace(/\^\{\\circ\}|\^\\circ(?![a-z])|\\degree(?![a-z])|\\circ(?![a-z])/g, '°')
    .replace(/\\alpha\b/g, 'α')
    .replace(/\\beta\b/g, 'β')
    .replace(/\\gamma\b/g, 'γ')
    .replace(/\\delta\b/g, 'δ')
    .replace(/\\Delta\b/g, 'Δ')
    .replace(/\\theta\b/g, 'θ')
    .replace(/\\lambda\b/g, 'λ')
    .replace(/\\mu\b/g, 'μ')
    .replace(/\\nu\b/g, 'ν')
    .replace(/\\rho\b/g, 'ρ')
    .replace(/\\sigma\b/g, 'σ')
    .replace(/\\Sigma\b/g, 'Σ')
    .replace(/\\omega\b/g, 'ω')
    .replace(/\\Omega\b/g, 'Ω')
    .replace(/\\pi\b/g, 'π')
    .replace(/\\phi\b/g, 'φ')
    .replace(/\\rightarrow\b|\\to\b/g, '→')
    .replace(/\\leftarrow\b/g, '←')
    .replace(/\\leftrightarrow\b/g, '↔')
    .replace(/\\Rightarrow\b/g, '⇒')
    .replace(/\\Leftrightarrow\b/g, '⇔')
    .replace(/\\%/g, '%')
    .replace(/\\([ ,;:])/g, ' ');

  // Exponents ^{...} and ^x -> Unicode superscript when possible
  s = s.replace(/\^\{([^{}]+)\}/g, (_m, exp: string) => {
    const sup = toUnicodeSuperscript(exp.trim());
    return sup ?? `^(${exp.trim()})`;
  });
  s = s.replace(/\^(-?\d+|[ni])/g, (_m, exp: string) => {
    const sup = toUnicodeSuperscript(exp.trim());
    return sup ?? `^${exp.trim()}`;
  });

  // Subscripts _{...} and _x -> Unicode subscript when possible
  s = s.replace(/_\{([^{}]+)\}/g, (_m, sub: string) => {
    const uni = toUnicodeSubscript(sub.trim());
    return uni ?? `_${sub.trim()}`;
  });
  s = s.replace(/_([0-9aehiklmnoprstuvx])/g, (_m, sub: string) => {
    const uni = toUnicodeSubscript(sub.trim());
    return uni ?? `_${sub.trim()}`;
  });

  // Strip remaining harmless braces & redundant whitespace
  s = s
    .replace(/\\([A-Za-z]+)/g, '$1')
    .replace(/[{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return s;
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function wrapTextLines(text: string, maxCharsPerLine: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxCharsPerLine) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, 4);
}

/**
 * Generates a crisp, legible fallback SVG visual for formulas that failed KaTeX rendering
 * so they integrate seamlessly into Aksara Latih's existing `QuestionDiagram` / `diagramSvg` flow.
 * Returns empty string if an image cannot be safely constructed.
 */
export function buildFormulaFallbackSvg(
  rawExpr: string,
  titleLabel = 'Notasi Rumus'
): string {
  const readable = formatReadableFormulaFallback(rawExpr);
  if (!readable) return '';

  // Guard against overly huge payloads or empty/punctuation-only content
  if (readable.length > 360) return '';

  const safeTitle = escapeXml(titleLabel.slice(0, 48));

  // Check if raw expression has a clean top-level fraction \frac{num}{den}
  const fracMatch = rawExpr
    .trim()
    .replace(/^\${1,2}|\${1,2}$/g, '')
    .trim()
    .match(/^([^{}\n]*?)\\(?:d|t)?frac\{([^{}]+)\}\{([^{}]+)\}(.*)$/);

  let svg = '';
  if (fracMatch && !fracMatch[2].includes('\\') && !fracMatch[3].includes('\\')) {
    const prefix = formatReadableFormulaFallback(fracMatch[1]);
    const num = formatReadableFormulaFallback(fracMatch[2]);
    const den = formatReadableFormulaFallback(fracMatch[3]);
    const suffix = formatReadableFormulaFallback(fracMatch[4]);
    const barHalf = Math.min(130, Math.max(48, Math.max(num.length, den.length) * 5.5));
    const cx = 240;

    svg = `<svg viewBox="0 0 480 170" xmlns="http://www.w3.org/2000/svg">
  <rect x="16" y="12" width="448" height="146" rx="12" fill="#f8fafc" stroke="#cbd5e1" stroke-width="1.5" />
  <circle cx="36" cy="30" r="4" fill="#2563eb" />
  <text x="48" y="34" font-size="11" font-weight="600" fill="#475569">${safeTitle}</text>
  <line x1="28" y1="46" x2="452" y2="46" stroke="#e2e8f0" stroke-width="1" />
  ${prefix ? `<text x="${cx - barHalf - 14}" y="106" text-anchor="end" font-size="16" font-weight="600" font-family="IBM Plex Mono, monospace" fill="#0f172a">${escapeXml(prefix)}</text>` : ''}
  <text x="${cx}" y="86" text-anchor="middle" font-size="16" font-weight="700" font-family="IBM Plex Mono, monospace" fill="#0f172a">${escapeXml(num)}</text>
  <line x1="${cx - barHalf}" y1="100" x2="${cx + barHalf}" y2="100" stroke="#0f172a" stroke-width="2" />
  <text x="${cx}" y="126" text-anchor="middle" font-size="16" font-weight="700" font-family="IBM Plex Mono, monospace" fill="#0f172a">${escapeXml(den)}</text>
  ${suffix ? `<text x="${cx + barHalf + 14}" y="106" text-anchor="start" font-size="16" font-weight="600" font-family="IBM Plex Mono, monospace" fill="#0f172a">${escapeXml(suffix)}</text>` : ''}
</svg>`;
  } else {
    const lines = wrapTextLines(readable, 38);
    if (lines.length === 0) return '';
    const lineHeight = 26;
    const height = Math.max(132, 76 + lines.length * lineHeight);
    const startY = 80;

    const textNodes = lines
      .map(
        (line, idx) =>
          `<text x="240" y="${startY + idx * lineHeight}" text-anchor="middle" font-size="15" font-weight="700" font-family="IBM Plex Mono, monospace" fill="#0f172a">${escapeXml(line)}</text>`
      )
      .join('\n  ');

    svg = `<svg viewBox="0 0 480 ${height}" xmlns="http://www.w3.org/2000/svg">
  <rect x="16" y="12" width="448" height="${height - 24}" rx="12" fill="#f8fafc" stroke="#cbd5e1" stroke-width="1.5" />
  <circle cx="36" cy="30" r="4" fill="#2563eb" />
  <text x="48" y="34" font-size="11" font-weight="600" fill="#475569">${safeTitle}</text>
  <line x1="28" y1="46" x2="452" y2="46" stroke="#e2e8f0" stroke-width="1" />
  ${textNodes}
  <line x1="48" y1="${height - 26}" x2="432" y2="${height - 26}" stroke="#e2e8f0" stroke-width="1" />
</svg>`;
  }

  const sanitized = sanitizeDiagramSvg(svg);
  if (!sanitized || !hasMeaningfulVisualGeometry(sanitized)) {
    return '';
  }
  return sanitized;
}

export type RichTextToken =
  | { kind: 'math'; latex: string; displayMode: boolean; katexHtml?: string; fallbackSvg?: string; readableFallback: string }
  | { kind: 'arabic'; text: string }
  | { kind: 'javanese'; text: string }
  | { kind: 'text'; text: string };

function isBalancedInPrefix(prefix: string, openChar: string, closeChar: string): boolean {
  let balance = 0;
  for (let i = 0; i < prefix.length; i++) {
    if (prefix[i] === openChar) balance += 1;
    else if (prefix[i] === closeChar) balance -= 1;
  }
  return balance > 0;
}

function splitTrailingUnpairedArabicBoundary(arRun: string): {
  arabicText: string;
  trailingText: string;
} {
  let end = arRun.length;
  // Strip trailing whitespace, ASCII punctuation, opening brackets/quotes, and unmatched closing brackets
  // so BiDi isolation never traps "(" or "«" before Latin text or flips unmatched ")" / "»".
  while (end > 0) {
    const ch = arRun[end - 1];
    if (/[\s.,:;!?\-–—(\[{«“‘]/.test(ch)) {
      end -= 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const prefix = arRun.slice(0, end - 1);
      const count = Array.from(prefix).filter((c) => c === ch).length;
      if (count % 2 === 0) {
        // Even quotes before this char -> this trailing quote has no matching opener inside arRun
        end -= 1;
        continue;
      }
      break;
    }
    if (ch === ')' || ch === ']' || ch === '}' || ch === '»' || ch === '”' || ch === '’') {
      const pairs: Record<string, string> = {
        ')': '(',
        ']': '[',
        '}': '{',
        '»': '«',
        '”': '“',
        '’': '‘',
      };
      const prefix = arRun.slice(0, end - 1);
      if (!isBalancedInPrefix(prefix, pairs[ch], ch)) {
        end -= 1;
        continue;
      }
    }
    break;
  }
  return {
    arabicText: arRun.slice(0, end),
    trailingText: arRun.slice(end),
  };
}

function tokenizeScriptRuns(plainText: string): RichTextToken[] {
  if (!plainText) return [];
  const rawTokens: RichTextToken[] = [];

  const pushNonArabicRun = (chunk: string) => {
    if (!chunk) return;
    const jvParts = chunk.split(JAVANESE_RUN_REGEX);
    for (const jvPart of jvParts) {
      if (!jvPart) continue;
      if (JAVANESE_CHAR_REGEX.test(jvPart)) {
        rawTokens.push({ kind: 'javanese', text: jvPart });
      } else {
        rawTokens.push({ kind: 'text', text: jvPart });
      }
    }
  };

  // Split by Arabic runs first
  const arParts = plainText.split(ARABIC_RUN_REGEX);
  for (const arPart of arParts) {
    if (!arPart) continue;
    if (ARABIC_CHAR_REGEX.test(arPart)) {
      const { arabicText, trailingText } = splitTrailingUnpairedArabicBoundary(arPart);
      if (arabicText) {
        rawTokens.push({ kind: 'arabic', text: arabicText });
      }
      if (trailingText) {
        pushNonArabicRun(trailingText);
      }
      continue;
    }

    pushNonArabicRun(arPart);
  }

  // Pass 1: Merge adjacent 'text' tokens cleanly
  const collapsedText: RichTextToken[] = [];
  for (const tok of rawTokens) {
    const prev = collapsedText[collapsedText.length - 1];
    if (tok.kind === 'text' && prev?.kind === 'text') {
      prev.text += tok.text;
    } else {
      collapsedText.push({ ...tok });
    }
  }

  // Pass 2: Merge adjacent Arabic spans separated solely by short neutral quotes/openers (e.g. لِضَمِيرِ "هُوَ")
  const mergedArabic: RichTextToken[] = [];
  for (let i = 0; i < collapsedText.length; i++) {
    const curr = collapsedText[i];
    const prev = mergedArabic[mergedArabic.length - 1];
    const next = collapsedText[i + 1];

    if (
      prev?.kind === 'arabic' &&
      curr.kind === 'text' &&
      next?.kind === 'arabic' &&
      curr.text.length <= 6 &&
      /^[\s"'«»()[\],.:;!?،؛؟\-–—]+$/.test(curr.text) &&
      !/[»)\]]/.test(curr.text)
    ) {
      prev.text += curr.text + next.text;
      i += 1;
      continue;
    }

    // If an Arabic token has an unmatched opener (e.g. odd quote ") and the next text token starts with the closer
    if (prev?.kind === 'arabic' && curr.kind === 'text' && curr.text.length > 0) {
      const firstChar = curr.text[0];
      if (firstChar === '"' || firstChar === "'") {
        const quoteCount = Array.from(prev.text).filter((c) => c === firstChar).length;
        if (quoteCount % 2 === 1) {
          prev.text += firstChar;
          const rest = curr.text.slice(1);
          if (rest) {
            mergedArabic.push({ kind: 'text', text: rest });
          }
          continue;
        }
      }
    }

    mergedArabic.push(curr);
  }

  // Pass 3: Re-merge any adjacent text tokens and ensure clean whitespace where Arabic abuts Latin/parens directly
  const finalTokens: RichTextToken[] = [];
  for (const tok of mergedArabic) {
    const prev = finalTokens[finalTokens.length - 1];
    if (tok.kind === 'text' && prev?.kind === 'text') {
      prev.text += tok.text;
      continue;
    }
    if (
      prev?.kind === 'text' &&
      tok.kind === 'arabic' &&
      /[A-Za-z0-9)\]}»]$/.test(prev.text)
    ) {
      prev.text += ' ';
    } else if (
      prev?.kind === 'arabic' &&
      tok.kind === 'text' &&
      /^[A-Za-z(\[{«]/.test(tok.text)
    ) {
      finalTokens.push({ kind: 'text', text: ` ${tok.text}` });
      continue;
    }
    finalTokens.push(tok);
  }

  return finalTokens;
}

/**
 * Parses rich text into typed segments (KaTeX math, fallback SVG formula if KaTeX fails,
 * Arabic RTL spans, Javanese script spans, and standard text).
 */
export function parseRichContentTokens(rawInput: string): RichTextToken[] {
  if (!rawInput || typeof rawInput !== 'string') return [];
  const normalized = normalizeFormulaRichText(rawInput);
  const mathParts = splitExistingMathSegments(normalized);
  const tokens: RichTextToken[] = [];

  for (const part of mathParts) {
    if (part.type === 'math') {
      const displayMode = Boolean(part.displayMode);
      const rendered = tryRenderLatexWithKaTeX(part.raw, displayMode);
      const readableFallback = formatReadableFormulaFallback(part.raw) || part.raw;
      if (rendered.ok) {
        tokens.push({
          kind: 'math',
          latex: rendered.latex,
          displayMode,
          katexHtml: rendered.html,
          readableFallback,
        });
      } else {
        const fallbackSvg = buildFormulaFallbackSvg(part.raw, 'Tampilan Rumus');
        tokens.push({
          kind: 'math',
          latex: part.raw,
          displayMode,
          ...(fallbackSvg ? { fallbackSvg } : {}),
          readableFallback,
        });
      }
    } else {
      tokens.push(...tokenizeScriptRuns(part.raw));
    }
  }

  return tokens;
}

/**
 * Validates formulas inside a normalized question item.
 * If any formula in `question` or `passage` fails KaTeX even after bounded repair
 * and no `diagramSvg` is already attached, attaches a clean formula SVG via the existing `diagramSvg` field
 * so it automatically persists in history, shared packages, and duel rooms.
 */
export function stripRedundantBenarSalahPrompt(questionText: string): string {
  if (!questionText) return '';
  if (!containsArabic(questionText)) return questionText;
  const cleaned = questionText
    .replace(
      /\s*[\[(]?\s*(?:BENAR\s+(?:atau|\/)\s+SALAH|Benar\s+(?:atau|\/)\s+Salah|TRUE\s+(?:or|\/)\s+FALSE)\s*\??\s*[\])]?\s*$/i,
      ''
    )
    .trim();
  return cleaned || questionText;
}

export function validateAndEnrichQuestionWithFormulaFallback(q: QuestionItem): QuestionItem {
  const normalizedPassage = q.passage ? normalizeFormulaRichText(q.passage) : '';
  const rawNormalizedQuestion = normalizeFormulaRichText(q.question);
  const normalizedQuestion =
    q.questionType === 'benar_salah'
      ? stripRedundantBenarSalahPrompt(rawNormalizedQuestion)
      : rawNormalizedQuestion;
  const normalizedOptions = q.options.map((opt) => normalizeFormulaRichText(opt));
  const normalizedExplanation = normalizeFormulaRichText(q.explanation);

  let diagramSvg = q.diagramSvg || '';
  let diagramCaption = q.diagramCaption || '';

  if (!diagramSvg) {
    const primaryTexts = [normalizedQuestion, normalizedPassage].filter(Boolean);
    for (const src of primaryTexts) {
      const tokens = parseRichContentTokens(src);
      const failedMath = tokens.find(
        (t): t is Extract<RichTextToken, { kind: 'math' }> =>
          t.kind === 'math' && !t.katexHtml && Boolean(t.fallbackSvg)
      );
      if (failedMath && failedMath.fallbackSvg) {
        diagramSvg = failedMath.fallbackSvg;
        diagramCaption =
          diagramCaption || 'Visualisasi rumus dalam bentuk gambar agar tetap terbaca jelas.';
        break;
      }
    }
  }

  return {
    ...q,
    passage: normalizedPassage,
    question: normalizedQuestion || q.question,
    options: normalizedOptions,
    explanation: normalizedExplanation || q.explanation,
    ...(diagramSvg ? { diagramSvg } : {}),
    ...(diagramSvg && diagramCaption ? { diagramCaption } : {}),
  };
}

/**
 * Converts formula-heavy quiz text into readable Unicode plain text (for clipboard copy & PDF export).
 */
export function formatTextWithReadableFormulas(rawInput: string): string {
  if (!rawInput || typeof rawInput !== 'string') return '';
  const normalized = normalizeFormulaRichText(rawInput);
  const parts = splitExistingMathSegments(normalized);
  return parts
    .map((p) => (p.type === 'math' ? formatReadableFormulaFallback(p.raw) : p.raw))
    .join('');
}
