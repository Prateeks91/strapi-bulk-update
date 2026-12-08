export interface CsvByteBoundedChunk {
  chunkIndex: number;
  startRowNumber: number;
  rows: Array<Record<string, string>>;
  byteLength: number;
}

const utf8Encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

export function estimateUtf8Bytes(str: string): number {
  if (!str) return 0;
  if (utf8Encoder) {
    return utf8Encoder.encode(str).length;
  }
  return str.length * 2;
}

/**
 * Splits parsed CSV rows into ordered sequential chunks bounded by BOTH serialized JSON
 * byte size (default 250 KB, safely under Strapi/koa-body 1 MB default limit and 1 MB reverse proxies)
 * AND max row count per request (default 100 rows).
 */
export function buildByteBoundedCsvChunks(
  rows: Array<Record<string, string>>,
  options: { maxBytes?: number; maxRows?: number } = {}
): CsvByteBoundedChunk[] {
  if (!Array.isArray(rows) || rows.length === 0) {
    return [];
  }

  const maxBytes = typeof options.maxBytes === 'number' && options.maxBytes > 0 ? options.maxBytes : 250 * 1024;
  const maxRows = typeof options.maxRows === 'number' && options.maxRows > 0 ? options.maxRows : 100;

  const chunks: CsvByteBoundedChunk[] = [];
  let currentRows: Array<Record<string, string>> = [];
  let currentBytes = 2; // "[]"
  let chunkStartIdx = 0;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const rowBytes = estimateUtf8Bytes(JSON.stringify(row)) + (currentRows.length > 0 ? 1 : 0);

    if (
      currentRows.length > 0 &&
      (currentRows.length >= maxRows || currentBytes + rowBytes > maxBytes)
    ) {
      chunks.push({
        chunkIndex: chunks.length,
        startRowNumber: chunkStartIdx + 2,
        rows: currentRows,
        byteLength: currentBytes,
      });
      currentRows = [];
      currentBytes = 2;
      chunkStartIdx = i;
    }

    currentRows.push(row);
    currentBytes += rowBytes;
  }

  if (currentRows.length > 0) {
    chunks.push({
      chunkIndex: chunks.length,
      startRowNumber: chunkStartIdx + 2,
      rows: currentRows,
      byteLength: currentBytes,
    });
  }

  return chunks;
}
