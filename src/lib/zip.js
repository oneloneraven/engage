const END = 0x06054b50;
const ENTRY = 0x02014b50;
const END_BYTES = 22;
const ENTRY_BYTES = 46;
const LOCAL_BYTES = 30;
const STORED = 0;
const DEFLATED = 8;

/**
 * The text of one file in a zip archive. Sizes come from the archive's directory, because GitHub writes its archives as
 * a stream and leaves them out of each file's own header.
 * @param {ArrayBuffer} archive
 * @param {string} name
 * @param {number} limit the most bytes the file may unpack to
 * @returns {Promise<string>}
 */
export async function readZipText(archive, name, limit) {
  try {
    const view = new DataView(archive);
    let end = archive.byteLength - END_BYTES;
    while (view.getUint32(end, true) !== END) end -= 1;
    let at = view.getUint32(end + 16, true);
    for (let left = view.getUint16(end + 10, true); left > 0; left--) {
      if (view.getUint32(at, true) !== ENTRY) break;
      const nameLength = view.getUint16(at + 28, true);
      if (new TextDecoder().decode(new Uint8Array(archive, at + ENTRY_BYTES, nameLength)) === name) {
        return await unpack(archive, view, at, limit);
      }
      at += ENTRY_BYTES + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    }
  } catch {
    throw new Error("zip-unreadable");
  }
  throw new Error("zip-unreadable");
}

/** @param {ArrayBuffer} archive @param {DataView} view @param {number} entry @param {number} limit */
async function unpack(archive, view, entry, limit) {
  const method = view.getUint16(entry + 10, true);
  const local = view.getUint32(entry + 42, true);
  const start = local + LOCAL_BYTES + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
  const packed = new Uint8Array(archive, start, view.getUint32(entry + 20, true));
  if (method !== STORED && method !== DEFLATED) throw new Error("zip-method");
  const body = /** @type {ReadableStream<Uint8Array>} */ (new Response(packed).body);
  const inflate = /** @type {ReadableWritablePair<Uint8Array, Uint8Array>} */ (new DecompressionStream("deflate-raw"));
  const contents = method === STORED ? body : body.pipeThrough(inflate);
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  for await (const chunk of contents) {
    size += chunk.byteLength;
    if (size > limit) throw new Error("zip-too-large");
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}
