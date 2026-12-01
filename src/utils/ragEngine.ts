export interface RagSourceDocument {
  sourceName: string;
  text: string;
}

export interface RagChunk {
  id: string;
  sourceName: string;
  sectionHeading: string;
  chunkIndex: number;
  normalizedPosition: number; // 0..1 position inside source document
  text: string;
  tokens: string[];
  tokenSet: Set<string>;
  tokenFreq: Map<string, number>;
  hasTable: boolean;
  hasFormula: boolean;
  hasArabic: boolean;
  embedding?: number[];
}

export interface RagIndex {
  chunks: RagChunk[];
  avgDocLength: number;
  idf: Map<string, number>;
  usesEmbeddings: boolean;
  totalSourceChars: number;
  embeddedChunkCount: number;
}

export interface RetrievedRagChunk {
  chunk: RagChunk;
  score: number;
  semanticScore: number;
  lexicalScore: number;
}

export interface RetrieveRagOptions {
  queryText: string;
  queryEmbedding?: number[];
  topK?: number;
  charBudget?: number;
  ensureBroadCoverage?: boolean;
  mmrLambda?: number;
  penalizedChunkIds?: Set<string>;
  preferredPositionBand?: [number, number];
  diversityJitter?: number;
}

const RAG_STOPWORDS = new Set([
  'yang', 'dan', 'atau', 'dari', 'pada', 'dalam', 'untuk', 'dengan', 'adalah',
  'sebagai', 'oleh', 'karena', 'agar', 'supaya', 'bahwa', 'dapat', 'bisa', 'akan',
  'telah', 'sudah', 'masih', 'juga', 'serta', 'namun', 'tetapi', 'yaitu', 'yakni',
  'tersebut', 'berikut', 'antara', 'sebuah', 'suatu', 'para', 'bagi', 'secara',
  'tentang', 'mengenai', 'terhadap', 'berdasarkan', 'melalui', 'menjadi', 'memiliki',
  'tidak', 'bukan', 'jika', 'bila', 'kalau', 'maka', 'saat', 'ketika', 'hingga',
  'sampai', 'the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was',
  'were', 'into', 'about', 'what', 'which', 'how', 'when', 'soal', 'materi',
  'bagian', 'fokus', 'indikator', 'konsep', 'bagian', 'paket', 'latihan',
]);

export function normalizeTextForRag(text: string): string {
  return text
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, '') // Strip Arabic harakat/tashkeel for root matching
    .replace(/[\u0622\u0623\u0625]/g, '\u0627') // Normalize Alef forms
    .replace(/\u0629/g, '\u0647') // Teh marbuta -> Heh
    .replace(/\u0649/g, '\u064A') // Alef maksura -> Yeh
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenizeForRag(text: string): string[] {
  const normalized = normalizeTextForRag(text);
  if (!normalized) return [];
  return normalized
    .split(' ')
    .filter((token) => token.length >= 2 && !RAG_STOPWORDS.has(token));
}

function buildChunkTokenStats(text: string): {
  tokens: string[];
  tokenSet: Set<string>;
  tokenFreq: Map<string, number>;
} {
  const tokens = tokenizeForRag(text);
  const tokenFreq = new Map<string, number>();
  for (const tok of tokens) {
    tokenFreq.set(tok, (tokenFreq.get(tok) || 0) + 1);
  }
  return {
    tokens,
    tokenSet: new Set(tokens),
    tokenFreq,
  };
}

function detectChunkFlags(text: string): {
  hasTable: boolean;
  hasFormula: boolean;
  hasArabic: boolean;
} {
  return {
    hasTable: /^\|[^|\n]+\|[^|\n]+\|/m.test(text),
    hasFormula:
      /\$[^$]+\$|\\(?:frac|sqrt|sum|int|alpha|beta|theta)|[=^±×÷]|(?:\b\d+(?:[.,]\d+)?\s*(?:m\/s|kg|mol|atm|joule|watt|volt|ohm|hz|%|rp)\b)/i.test(
        text
      ),
    hasArabic: /[\u0600-\u06FF]/.test(text),
  };
}

function isHeadingLine(line: string): string | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 140) return null;

  if (/^#{1,4}\s+.+/.test(trimmed)) {
    return trimmed.replace(/^#{1,4}\s+/, '').trim();
  }
  if (/^={2,}\s*.+?\s*={2,}$/.test(trimmed)) {
    return trimmed.replace(/^=+\s*|\s*=+$/g, '').trim();
  }
  if (
    /^(?:bab|unit|modul|kompetensi|materi|slide|sheet|bagian|topik|kd|ki|cp|tp)\s*[\d.:a-zA-Z-]*\s*[:.-]?/i.test(
      trimmed
    ) &&
    trimmed.length >= 5
  ) {
    return trimmed;
  }
  if (/^\d+(?:\.\d+){0,2}[.)]\s+[A-Z\u0600-\u06FF]/.test(trimmed) && trimmed.length <= 100) {
    return trimmed;
  }
  return null;
}

function splitLargeTableSafely(tableLines: string[], maxChars: number): string[] {
  const fullTable = tableLines.join('\n');
  if (fullTable.length <= maxChars || tableLines.length <= 3) {
    return [fullTable];
  }

  // Keep Markdown table header + separator repeated in every sub-chunk so column meaning is never lost
  const hasSeparator = tableLines.length >= 2 && /^\|[\s:-|]+\|$/.test(tableLines[1].trim());
  const headerPrefix = hasSeparator ? [tableLines[0], tableLines[1]] : [tableLines[0]];
  const bodyLines = tableLines.slice(headerPrefix.length);
  const headerChars = headerPrefix.join('\n').length + 1;

  const chunks: string[] = [];
  let current: string[] = [...headerPrefix];
  let currentLen = headerChars;

  for (const rowLine of bodyLines) {
    if (current.length > headerPrefix.length && currentLen + rowLine.length + 1 > maxChars) {
      chunks.push(current.join('\n'));
      current = [...headerPrefix, rowLine];
      currentLen = headerChars + rowLine.length + 1;
    } else {
      current.push(rowLine);
      currentLen += rowLine.length + 1;
    }
  }
  if (current.length > headerPrefix.length) {
    chunks.push(current.join('\n'));
  }

  return chunks.length > 0 ? chunks : [fullTable];
}

function splitProseBlocksWithOverlap(
  blocks: string[],
  targetChars: number,
  maxChars: number,
  overlapChars: number
): string[] {
  const results: string[] = [];
  let currentParts: string[] = [];
  let currentLen = 0;

  const flush = () => {
    const joined = currentParts.join('\n\n').trim();
    if (joined) results.push(joined);
  };

  for (const rawBlock of blocks) {
    const block = rawBlock.trim();
    if (!block) continue;

    // If a single block (e.g. giant paragraph) exceeds maxChars, split on sentence boundaries
    if (block.length > maxChars && !block.startsWith('|')) {
      if (currentParts.length > 0) {
        flush();
        currentParts = [];
        currentLen = 0;
      }
      const sentences = block.split(/(?<=[.!?؟])\s+/);
      let sentBuf = '';
      for (const sent of sentences) {
        if (sentBuf && sentBuf.length + sent.length + 1 > targetChars) {
          results.push(sentBuf.trim());
          const tail = sentBuf.slice(Math.max(0, sentBuf.length - overlapChars)).trim();
          sentBuf = tail ? `${tail} ${sent}` : sent;
        } else {
          sentBuf = sentBuf ? `${sentBuf} ${sent}` : sent;
        }
      }
      if (sentBuf.trim()) {
        results.push(sentBuf.trim());
      }
      continue;
    }

    const isLoneHeading =
      currentParts.length === 1 && /^#{1,4}\s+[^\n]+$/.test(currentParts[0].trim());

    if (
      currentParts.length > 0 &&
      !isLoneHeading &&
      currentLen + block.length + 2 > targetChars
    ) {
      flush();
      const prevJoined = currentParts.join('\n\n');
      const overlapText =
        prevJoined.length > overlapChars && !block.startsWith('|')
          ? prevJoined.slice(prevJoined.length - overlapChars).replace(/^\S*\s+/, '').trim()
          : '';
      currentParts = overlapText ? [overlapText, block] : [block];
      currentLen = currentParts.join('\n\n').length;
    } else {
      currentParts.push(block);
      currentLen += (currentParts.length > 1 ? 2 : 0) + block.length;
    }
  }

  if (currentParts.length > 0) {
    flush();
  }

  return results;
}

export function chunkSourceDocuments(
  docs: RagSourceDocument[],
  options?: {
    targetChunkChars?: number;
    maxChunkChars?: number;
    overlapChars?: number;
    maxChunks?: number;
  }
): RagChunk[] {
  const targetChars = options?.targetChunkChars ?? 1050;
  const maxChars = options?.maxChunkChars ?? 1450;
  const overlapChars = options?.overlapChars ?? 130;
  const maxChunks = options?.maxChunks ?? 200;

  const rawChunks: Array<Omit<RagChunk, 'tokens' | 'tokenSet' | 'tokenFreq' | 'hasTable' | 'hasFormula' | 'hasArabic'>> = [];

  for (const doc of docs) {
    const cleanText = doc.text.replace(/\r\n?/g, '\n').trim();
    if (!cleanText) continue;

    // Group document lines into logical sections separated by headings & tables
    const lines = cleanText.split('\n');
    let currentHeading = 'Materi Utama';
    const sectionSegments: Array<{ heading: string; blocks: string[] }> = [];
    let currentBlocks: string[] = [];
    let proseLines: string[] = [];
    let tableLines: string[] = [];

    const flushProse = () => {
      if (proseLines.length > 0) {
        const joined = proseLines.join('\n').trim();
        if (joined) currentBlocks.push(joined);
        proseLines = [];
      }
    };
    const flushTable = () => {
      if (tableLines.length > 0) {
        const tableParts = splitLargeTableSafely(
          tableLines,
          Math.max(450, Math.min(targetChars - 80, maxChars - 120))
        );
        currentBlocks.push(...tableParts);
        tableLines = [];
      }
    };
    const flushSection = () => {
      flushProse();
      flushTable();
      if (currentBlocks.length > 0) {
        sectionSegments.push({ heading: currentHeading, blocks: currentBlocks });
        currentBlocks = [];
      }
    };

    for (const line of lines) {
      const trimmed = line.trim();
      const detectedHeading = isHeadingLine(line);
      if (detectedHeading) {
        flushSection();
        currentHeading = detectedHeading;
        currentBlocks.push(`### ${detectedHeading}`);
        continue;
      }

      if (trimmed.startsWith('|') && trimmed.includes('|', 1)) {
        flushProse();
        tableLines.push(trimmed);
      } else {
        flushTable();
        if (!trimmed) {
          flushProse();
        } else {
          proseLines.push(line);
        }
      }
    }
    flushSection();

    const docChunks: Array<{ heading: string; text: string }> = [];
    for (const sec of sectionSegments) {
      const splitPieces = splitProseBlocksWithOverlap(
        sec.blocks,
        targetChars,
        maxChars,
        overlapChars
      );
      for (const piece of splitPieces) {
        if (piece.length >= 20) {
          docChunks.push({ heading: sec.heading, text: piece });
        }
      }
    }

    const totalDocChunks = Math.max(1, docChunks.length);
    docChunks.forEach((item, idx) => {
      rawChunks.push({
        id: `${doc.sourceName}#${idx + 1}`,
        sourceName: doc.sourceName,
        sectionHeading: item.heading,
        chunkIndex: idx,
        normalizedPosition: totalDocChunks === 1 ? 0.5 : idx / (totalDocChunks - 1),
        text: item.text,
      });
    });
  }

  // If very large multi-file upload produces > maxChunks, downsample uniformly while preserving first & last chunks
  let selectedRaw = rawChunks;
  if (rawChunks.length > maxChunks) {
    const sampled: typeof rawChunks = [];
    for (let i = 0; i < maxChunks; i += 1) {
      const idx = Math.min(
        rawChunks.length - 1,
        Math.floor((i * (rawChunks.length - 1)) / Math.max(1, maxChunks - 1))
      );
      sampled.push(rawChunks[idx]);
    }
    selectedRaw = sampled;
  }

  return selectedRaw.map((chunk) => {
    const stats = buildChunkTokenStats(`${chunk.sectionHeading} ${chunk.text}`);
    const flags = detectChunkFlags(chunk.text);
    return {
      ...chunk,
      ...stats,
      ...flags,
    };
  });
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

export async function buildRagIndex(
  docs: RagSourceDocument[],
  embedBatchFn?: (texts: string[]) => Promise<Array<number[] | undefined>>
): Promise<RagIndex> {
  const chunks = chunkSourceDocuments(docs);
  const totalSourceChars = docs.reduce((sum, d) => sum + d.text.length, 0);
  const nDocs = chunks.length;

  const docFreq = new Map<string, number>();
  let totalTokens = 0;
  for (const ch of chunks) {
    totalTokens += ch.tokens.length;
    for (const tok of ch.tokenSet) {
      docFreq.set(tok, (docFreq.get(tok) || 0) + 1);
    }
  }

  const avgDocLength = nDocs > 0 ? totalTokens / nDocs : 1;
  const idf = new Map<string, number>();
  for (const [tok, df] of docFreq.entries()) {
    // Smooth Okapi BM25 IDF
    idf.set(tok, Math.log(1 + (nDocs - df + 0.5) / (df + 0.5)));
  }

  let embeddedChunkCount = 0;
  // Activate dense vector embeddings when material benefits from semantic retrieval (>= 5 chunks or >= 6000 chars)
  if (embedBatchFn && (nDocs >= 5 || totalSourceChars >= 6000)) {
    const MAX_EMBED_CHUNKS = 72;
    const targetIndices: number[] = [];
    if (nDocs <= MAX_EMBED_CHUNKS) {
      for (let i = 0; i < nDocs; i += 1) targetIndices.push(i);
    } else {
      for (let i = 0; i < MAX_EMBED_CHUNKS; i += 1) {
        const idx = Math.min(
          nDocs - 1,
          Math.floor((i * (nDocs - 1)) / Math.max(1, MAX_EMBED_CHUNKS - 1))
        );
        if (!targetIndices.includes(idx)) targetIndices.push(idx);
      }
    }

    const EMBED_BATCH_SIZE = 24;
    const batches: number[][] = [];
    for (let i = 0; i < targetIndices.length; i += EMBED_BATCH_SIZE) {
      batches.push(targetIndices.slice(i, i + EMBED_BATCH_SIZE));
    }

    try {
      const batchVectors = await Promise.all(
        batches.map(async (indices) => {
          const texts = indices.map((idx) => {
            const ch = chunks[idx];
            return `[${ch.sourceName} | ${ch.sectionHeading}]\n${ch.text.slice(0, 1800)}`;
          });
          const vecs = await embedBatchFn(texts);
          return { indices, vecs };
        })
      );

      for (const { indices, vecs } of batchVectors) {
        indices.forEach((chunkIdx, pos) => {
          const vec = vecs[pos];
          if (Array.isArray(vec) && vec.length > 0) {
            chunks[chunkIdx].embedding = vec;
            embeddedChunkCount += 1;
          }
        });
      }
    } catch {
      // Graceful fallback to pure BM25 + heading/phrase scoring if embedding service is unavailable
    }
  }

  return {
    chunks,
    avgDocLength,
    idf,
    usesEmbeddings: embeddedChunkCount > 0,
    totalSourceChars,
    embeddedChunkCount,
  };
}

function computeBm25Raw(chunk: RagChunk, queryTokens: string[], index: RagIndex): number {
  if (queryTokens.length === 0 || chunk.tokens.length === 0) return 0;
  const k1 = 1.4;
  const b = 0.72;
  const docLen = chunk.tokens.length;
  const uniqueQuery = Array.from(new Set(queryTokens));

  let score = 0;
  for (const qTok of uniqueQuery) {
    const tf = chunk.tokenFreq.get(qTok) || 0;
    if (tf === 0) continue;
    const termIdf = index.idf.get(qTok) || 0.5;
    const denom = tf + k1 * (1 - b + b * (docLen / Math.max(1, index.avgDocLength)));
    score += termIdf * ((tf * (k1 + 1)) / denom);
  }
  return score;
}

function jaccardTokenOverlap(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let common = 0;
  for (const item of a) {
    if (b.has(item)) common += 1;
  }
  const union = a.size + b.size - common;
  return union > 0 ? common / union : 0;
}

export function retrieveRagContext(
  index: RagIndex,
  options: RetrieveRagOptions
): RetrievedRagChunk[] {
  const {
    queryText,
    queryEmbedding,
    topK = 16,
    charBudget = 28000,
    ensureBroadCoverage = true,
    mmrLambda = 0.74,
    penalizedChunkIds,
    preferredPositionBand,
    diversityJitter = 0,
  } = options;

  if (index.chunks.length === 0) return [];

  const queryTokens = tokenizeForRag(queryText);
  const queryTokenSet = new Set(queryTokens);
  const normalizedQuery = normalizeTextForRag(queryText);
  const queryWantsQuantitative =
    /\b(?:rumus|hitung|nilai|tabel|grafik|data|angka|persamaan|bobot|persentase|kurva|skor)\b/i.test(
      queryText
    );

  // Extract 2-3 word query phrases for exact-phrase boosts
  const queryPhrases: string[] = [];
  if (queryTokens.length >= 2) {
    for (let i = 0; i < Math.min(queryTokens.length - 1, 18); i += 1) {
      queryPhrases.push(`${queryTokens[i]} ${queryTokens[i + 1]}`);
    }
  }

  const rawBm25Scores = index.chunks.map((ch) => computeBm25Raw(ch, queryTokens, index));
  const maxBm25 = Math.max(0.0001, ...rawBm25Scores);

  const scoredCandidates = index.chunks.map((chunk, idx) => {
    const bm25Norm = rawBm25Scores[idx] / maxBm25;

    // Heading overlap boost
    const headingTokens = tokenizeForRag(chunk.sectionHeading);
    let headingMatches = 0;
    for (const hTok of headingTokens) {
      if (queryTokenSet.has(hTok)) headingMatches += 1;
    }
    const headingScore =
      headingTokens.length > 0 ? Math.min(1, headingMatches / Math.min(4, headingTokens.length)) : 0;

    // Exact phrase overlap
    const normalizedChunk = normalizeTextForRag(chunk.text);
    let phraseHits = 0;
    for (const ph of queryPhrases) {
      if (normalizedChunk.includes(ph)) phraseHits += 1;
    }
    const phraseScore =
      queryPhrases.length > 0 ? Math.min(1, phraseHits / Math.min(3, queryPhrases.length)) : 0;

    const exactContainsQuery =
      normalizedQuery.length >= 5 && normalizedQuery.length <= 60 && normalizedChunk.includes(normalizedQuery)
        ? 0.25
        : 0;

    const quantBonus =
      queryWantsQuantitative && (chunk.hasTable || chunk.hasFormula) ? 0.1 : 0;

    const lexicalScore = Math.min(
      1,
      bm25Norm * 0.65 + headingScore * 0.22 + phraseScore * 0.18 + exactContainsQuery + quantBonus
    );

    let semanticScore = 0;
    const canUseSemantic =
      Boolean(queryEmbedding?.length) && Boolean(chunk.embedding?.length);
    if (canUseSemantic) {
      const cos = cosineSimilarity(queryEmbedding!, chunk.embedding!);
      // Map typical cosine range [0.25..0.85] smoothly to [0..1]
      semanticScore = Math.min(1, Math.max(0, (cos - 0.2) / 0.65));
    }

    let baseRelevance = canUseSemantic
      ? semanticScore * 0.56 + lexicalScore * 0.44
      : lexicalScore;

    if (
      preferredPositionBand &&
      chunk.normalizedPosition >= preferredPositionBand[0] &&
      chunk.normalizedPosition <= preferredPositionBand[1]
    ) {
      baseRelevance += 0.16;
    }
    if (penalizedChunkIds?.has(chunk.id)) {
      baseRelevance *= 0.34;
    }
    if (diversityJitter > 0) {
      baseRelevance += Math.random() * diversityJitter;
    }

    return {
      chunk,
      score: Number(Math.min(1.25, baseRelevance).toFixed(4)),
      semanticScore: Number(semanticScore.toFixed(4)),
      lexicalScore: Number(lexicalScore.toFixed(4)),
    };
  });

  // Sort high-to-low first
  const ranked = [...scoredCandidates].sort((a, b) => b.score - a.score);
  const selected: RetrievedRagChunk[] = [];
  const selectedIds = new Set<string>();
  let usedChars = 0;

  const trySelect = (item: RetrievedRagChunk): boolean => {
    if (selectedIds.has(item.chunk.id)) return false;
    const chunkLen = item.chunk.text.length + 90;
    if (selected.length > 0 && usedChars + chunkLen > charBudget) return false;
    selected.push(item);
    selectedIds.add(item.chunk.id);
    usedChars += chunkLen;
    return true;
  };

  // Phase 1: Stratified coverage across Early / Middle / Late bands so large docs aren't biased to Page 1
  if (ensureBroadCoverage && ranked.length >= 3 && topK >= 4) {
    const bands: Array<[number, number]> = [
      [0, 0.33],
      [0.33, 0.67],
      [0.67, 1.01],
    ];
    for (const [minPos, maxPos] of bands) {
      const bestInBand = ranked.find(
        (item) =>
          !selectedIds.has(item.chunk.id) &&
          item.chunk.normalizedPosition >= minPos &&
          item.chunk.normalizedPosition < maxPos
      );
      if (bestInBand) {
        trySelect(bestInBand);
      }
    }
  }

  // Phase 2: Maximal Marginal Relevance (MMR) greedy selection for relevance + low redundancy
  const topScore = ranked[0]?.score ?? 0;
  const minTargetedScore = ensureBroadCoverage ? 0 : Math.min(0.18, topScore * 0.25);
  const pool = ranked.slice(0, Math.min(ranked.length, Math.max(topK * 4, 48)));
  while (selected.length < topK && usedChars < charBudget) {
    let bestCandidate: RetrievedRagChunk | null = null;
    let bestMmr = -Infinity;

    for (const cand of pool) {
      if (selectedIds.has(cand.chunk.id)) continue;
      if (selected.length >= 2 && cand.score < minTargetedScore) continue;
      if (usedChars + cand.chunk.text.length + 90 > charBudget && selected.length > 0) {
        continue;
      }

      let maxSimToSelected = 0;
      for (const chosen of selected) {
        const sim = jaccardTokenOverlap(cand.chunk.tokenSet, chosen.chunk.tokenSet);
        if (sim > maxSimToSelected) maxSimToSelected = sim;
      }

      const mmrScore = mmrLambda * cand.score - (1 - mmrLambda) * maxSimToSelected;
      if (mmrScore > bestMmr) {
        bestMmr = mmrScore;
        bestCandidate = cand;
      }
    }

    if (!bestCandidate) break;
    if (!trySelect(bestCandidate)) break;
  }

  // Order highest-relevance hits first so LLM attends strongest to primary matched sources
  return selected.sort((a, b) => b.score - a.score);
}

export function formatRagContextForPrompt(
  retrieved: RetrievedRagChunk[],
  totalChunksInIndex: number
): string {
  if (retrieved.length === 0) return '';

  const blocks = retrieved.map((item, idx) => {
    const posLabel =
      item.chunk.normalizedPosition < 0.34
        ? 'Awal'
        : item.chunk.normalizedPosition < 0.67
          ? 'Tengah'
          : 'Akhir';
    const relPct = Math.max(1, Math.min(99, Math.round(item.score * 100)));
    return `[Sumber RAG #${idx + 1} | File: "${item.chunk.sourceName}" | Bagian: "${item.chunk.sectionHeading}" | Posisi: ${posLabel} | Skor: ${relPct}%]\n${item.chunk.text}`;
  });

  return `Ditemukan ${retrieved.length} potongan materi paling relevan (dari total ${totalChunksInIndex} bagian terindeks):\n\n${blocks.join('\n\n')}`;
}
