import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { createGunzip } from 'node:zlib';

/** Deterministic RFC 4122 UUIDv5 (SHA-1) using built-in node:crypto. */
export function uuidV5(namespaceUuid: string, name: string): string {
  const nsHex = namespaceUuid.replaceAll('-', '');
  if (nsHex.length !== 32) {
    throw new Error(`Invalid namespace UUID: ${namespaceUuid}`);
  }
  const nsBytes = Buffer.from(nsHex, 'hex');
  const hash = createHash('sha1').update(nsBytes).update(name, 'utf8').digest();
  const bytes = Buffer.from(hash.subarray(0, 16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x50; // version 5
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80; // RFC 4122 variant
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/** Parses JPEG SOF0/SOF1/SOF2 width & height directly from buffer bytes. */
export function parseJpegDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let i = 2;
  while (i + 3 < buf.length) {
    while (i < buf.length && buf[i] === 0xff) i += 1;
    if (i >= buf.length) break;
    const marker = buf[i]!;
    i += 1;
    if (marker === 0xd9 || marker === 0xda) break; // EOI / SOS
    if (marker >= 0xd0 && marker <= 0xd7) continue; // RSTn
    if (i + 2 > buf.length) break;
    const segLen = buf.readUInt16BE(i);
    if (segLen < 2 || i + segLen > buf.length) break;
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (i + 7 <= buf.length) {
        const height = buf.readUInt16BE(i + 3);
        const width = buf.readUInt16BE(i + 5);
        if (width > 0 && height > 0) {
          return { width, height };
        }
      }
      break;
    }
    i += segLen;
  }
  return null;
}

/** Parses PNG IHDR width & height directly from buffer bytes. */
export function parsePngDimensions(buf: Buffer): { width: number; height: number } | null {
  if (
    buf.length < 24 ||
    buf[0] !== 0x89 ||
    buf[1] !== 0x50 ||
    buf[2] !== 0x4e ||
    buf[3] !== 0x47
  ) {
    return null;
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (width > 0 && height > 0) {
    return { width, height };
  }
  return null;
}

/** Detects image dimensions for JPEG or PNG buffers. */
export function parseImageDimensions(buf: Buffer): { width: number; height: number } | null {
  return parseJpegDimensions(buf) ?? parsePngDimensions(buf);
}

// ---------------------------------------------------------------------------
// Zero-dependency streaming POSIX USTAR / PAX / GNU .tar.gz reader
// ---------------------------------------------------------------------------

function readTarString(buf: Buffer, offset: number, length: number): string {
  let end = offset;
  const max = Math.min(buf.length, offset + length);
  while (end < max && buf[end] !== 0) end += 1;
  return buf.subarray(offset, end).toString('utf8');
}

function readTarSize(buf: Buffer, offset: number, length: number): number {
  const first = buf[offset] ?? 0;
  if ((first & 0x80) !== 0) {
    let val = 0;
    for (let i = 1; i < length; i++) {
      val = val * 256 + (buf[offset + i] ?? 0);
    }
    return val;
  }
  const raw = readTarString(buf, offset, length).trim();
  if (!raw) return 0;
  return Number.parseInt(raw, 8);
}

function parsePaxPath(data: Buffer): string | null {
  const text = data.toString('utf8');
  let pos = 0;
  while (pos < text.length) {
    const spaceIdx = text.indexOf(' ', pos);
    if (spaceIdx < 0) break;
    const len = Number.parseInt(text.slice(pos, spaceIdx), 10);
    if (!Number.isFinite(len) || len <= 0) break;
    const record = text.slice(spaceIdx + 1, pos + len - 1);
    if (record.startsWith('path=')) {
      return record.slice(5);
    }
    pos += len;
  }
  return null;
}

function isAllZeroBlock(block: Buffer): boolean {
  for (let i = 0; i < block.length; i++) {
    if (block[i] !== 0) return false;
  }
  return true;
}

export async function streamTarGzFiles(
  tarGzPath: string,
  shouldRead: (entryPath: string) => boolean,
  onFile: (
    entryPath: string,
    data: Buffer,
  ) => Promise<'continue' | 'stop' | void> | 'continue' | 'stop' | void,
): Promise<void> {
  const fileStream = createReadStream(tarGzPath);
  const gunzip = createGunzip();
  fileStream.pipe(gunzip);

  const iterator = gunzip[Symbol.asyncIterator]();
  let pendingChunks: Buffer[] = [];
  let pendingOffset = 0;
  let pendingBytes = 0;
  let eof = false;

  async function fillTo(needed: number): Promise<boolean> {
    while (pendingBytes < needed && !eof) {
      const next = await iterator.next();
      if (next.done) {
        eof = true;
        break;
      }
      const chunk = Buffer.isBuffer(next.value) ? next.value : Buffer.from(next.value);
      if (chunk.length > 0) {
        pendingChunks.push(chunk);
        pendingBytes += chunk.length;
      }
    }
    return pendingBytes >= needed;
  }

  async function readExact(n: number): Promise<Buffer | null> {
    if (n === 0) return Buffer.alloc(0);
    if (!(await fillTo(n))) return null;

    const first = pendingChunks[0]!;
    const availInFirst = first.length - pendingOffset;
    if (availInFirst >= n) {
      const slice = Buffer.from(first.subarray(pendingOffset, pendingOffset + n));
      pendingOffset += n;
      pendingBytes -= n;
      if (pendingOffset >= first.length) {
        pendingChunks.shift();
        pendingOffset = 0;
      }
      return slice;
    }

    const out = Buffer.allocUnsafe(n);
    let written = 0;
    while (written < n) {
      const head = pendingChunks[0]!;
      const take = Math.min(n - written, head.length - pendingOffset);
      head.copy(out, written, pendingOffset, pendingOffset + take);
      written += take;
      pendingOffset += take;
      pendingBytes -= take;
      if (pendingOffset >= head.length) {
        pendingChunks.shift();
        pendingOffset = 0;
      }
    }
    return out;
  }

  async function skipExact(n: number): Promise<boolean> {
    let remaining = n;
    while (remaining > 0) {
      if (pendingBytes === 0) {
        const next = await iterator.next();
        if (next.done) {
          eof = true;
          return false;
        }
        const chunk = Buffer.isBuffer(next.value) ? next.value : Buffer.from(next.value);
        if (chunk.length > 0) {
          pendingChunks.push(chunk);
          pendingBytes += chunk.length;
        }
        continue;
      }
      const head = pendingChunks[0]!;
      const avail = head.length - pendingOffset;
      const take = Math.min(remaining, avail);
      remaining -= take;
      pendingOffset += take;
      pendingBytes -= take;
      if (pendingOffset >= head.length) {
        pendingChunks.shift();
        pendingOffset = 0;
      }
    }
    return true;
  }

  let pendingLongName: string | null = null;
  let pendingPaxPath: string | null = null;

  try {
    while (true) {
      const header = await readExact(512);
      if (!header || isAllZeroBlock(header)) break;

      const name = readTarString(header, 0, 100);
      const prefix = readTarString(header, 345, 155);
      const size = readTarSize(header, 124, 12);
      const typeFlag = String.fromCharCode(header[156] ?? 0);
      const padding = (512 - (size % 512)) % 512;

      if (typeFlag === 'L') {
        const data = await readExact(size);
        if (!data) break;
        if (padding > 0 && !(await skipExact(padding))) break;
        pendingLongName = data.toString('utf8').replace(/\0+$/, '');
        continue;
      }

      if (typeFlag === 'x') {
        const data = await readExact(size);
        if (!data) break;
        if (padding > 0 && !(await skipExact(padding))) break;
        const p = parsePaxPath(data);
        if (p) pendingPaxPath = p;
        continue;
      }

      const fullPath =
        pendingPaxPath ?? pendingLongName ?? (prefix ? `${prefix}/${name}` : name);
      pendingLongName = null;
      pendingPaxPath = null;

      const isRegularFile = typeFlag === '0' || typeFlag === '\0' || typeFlag === '';
      if (isRegularFile && shouldRead(fullPath)) {
        const data = await readExact(size);
        if (!data) break;
        if (padding > 0 && !(await skipExact(padding))) break;
        const signal = await onFile(fullPath, data);
        if (signal === 'stop') break;
      } else {
        if (size + padding > 0 && !(await skipExact(size + padding))) break;
      }
    }
  } finally {
    fileStream.destroy();
    gunzip.destroy();
    pendingChunks = [];
  }
}
