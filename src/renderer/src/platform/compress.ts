/**
 * Compression with the browser's built-in streams, for encoders in core that
 * take a compressor (PNG). `deflate` here is the zlib format PNG needs.
 */

async function run(
  stream: CompressionStream | DecompressionStream,
  data: Uint8Array,
): Promise<Uint8Array> {
  const out = new Response(new Blob([data as BlobPart]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

export const deflate = (data: Uint8Array) => run(new CompressionStream('deflate'), data);

export const inflate = (data: Uint8Array) => run(new DecompressionStream('deflate'), data);
