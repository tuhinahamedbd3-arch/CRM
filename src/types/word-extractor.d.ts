declare module 'word-extractor' {
  export interface ExtractedWordDocument {
    getBody(options?: { includeHeadersAndFooters?: boolean }): string;
    getHeaders(options?: { includeFooters?: boolean }): string;
    getFooters(): string;
    getAnnotations(): string;
  }

  export default class WordExtractor {
    extract(input: string | Buffer): Promise<ExtractedWordDocument>;
  }
}
