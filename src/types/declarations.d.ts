declare module 'word-extractor' {
  export default class WordExtractor {
    extract(filePathOrBuffer: string | Buffer): Promise<{
      getBody(): string;
      getHeaders(): string;
      getFooters(): string;
      getFootnotes(): string;
      getEndnotes(): string;
    }>;
  }
}
