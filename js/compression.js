// Detects and applies the compression used by a .dat file.
// Uses the built-in Compression Streams API (all modern browsers, Node 18+).

export const Compression = Object.freeze({ GZIP: 'gzip', ZLIB: 'zlib', NONE: 'none' });

export function detectCompression(bytes) {
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) return Compression.GZIP;
  // zlib header: CMF 0x78, and (CMF*256 + FLG) divisible by 31
  if (bytes[0] === 0x78 && ((bytes[0] << 8) | bytes[1]) % 31 === 0) return Compression.ZLIB;
  return Compression.NONE;
}

async function pipe(bytes, stream) {
  const out = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

export async function decompress(bytes) {
  const kind = detectCompression(bytes);
  if (kind === Compression.GZIP) return { kind, data: await pipe(bytes, new DecompressionStream('gzip')) };
  if (kind === Compression.ZLIB) return { kind, data: await pipe(bytes, new DecompressionStream('deflate')) };
  return { kind, data: bytes };
}

export async function compress(bytes, kind) {
  if (kind === Compression.GZIP) return pipe(bytes, new CompressionStream('gzip'));
  if (kind === Compression.ZLIB) return pipe(bytes, new CompressionStream('deflate'));
  return bytes;
}
