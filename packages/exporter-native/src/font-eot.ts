// W3C EOT (0x00020001) 容器封装，供 OOXML ppt/fonts/font*.fntdata 嵌入使用。

/** 读取 sfnt 目录中指定表在缓冲区中的偏移与长度。 */
function sfntTableRange(sfnt: Buffer, tag: string): { offset: number; length: number } | undefined {
  if (sfnt.byteLength < 12) return undefined;
  const numTables = sfnt.readUInt16BE(4);
  for (let i = 0; i < numTables; i += 1) {
    const off = 12 + i * 16;
    if (off + 16 > sfnt.byteLength) return undefined;
    if (sfnt.toString("ascii", off, off + 4) === tag) {
      const offset = sfnt.readUInt32BE(off + 8);
      const length = sfnt.readUInt32BE(off + 12);
      if (offset + length <= sfnt.byteLength) return { offset, length };
      return undefined;
    }
  }
  return undefined;
}

/** 构造带字节长度前缀与 2 字节 NUL 终止符的 UTF-16LE EOT 字符串字段。 */
function eotUtf16Field(text: string): Buffer {
  const utf16 = Buffer.from(text, "utf16le");
  const out = Buffer.alloc(2 + utf16.byteLength + 2);
  out.writeUInt16LE(utf16.byteLength, 0);
  utf16.copy(out, 2);
  return out;
}

/**
 * 将 TrueType 子集封装为 OOXML `application/x-fontdata`（W3C EOT 0x00020001）容器。
 * PowerPoint 与 LibreOffice Impress 均按 EOT 头（魔数 0x504C）识别 `.fntdata`，
 * 直接写入裸 TTF 会导致无宿主字体的 Office/LibreOffice 静默回退系统字体。
 */
export function wrapTtfAsEot(ttf: Buffer, family: string, weight: number, italic = false): Buffer {
  const isBold = weight > 500;
  const subFamily = isBold ? (italic ? "Bold Italic" : "Bold") : italic ? "Italic" : "Regular";
  const fullName = subFamily === "Regular" ? family : `${family} ${subFamily}`;
  const strings = Buffer.concat([
    eotUtf16Field(family),
    eotUtf16Field(subFamily),
    eotUtf16Field("1.0"),
    eotUtf16Field(fullName),
    Buffer.alloc(2),
  ]);
  const headerLen = 82 + strings.byteLength;
  const hdr = Buffer.alloc(82);
  hdr.writeUInt32LE(headerLen + ttf.byteLength, 0);
  hdr.writeUInt32LE(ttf.byteLength, 4);
  hdr.writeUInt32LE(0x00020001, 8);
  hdr.writeUInt32LE(0, 12);
  hdr.writeUInt8(1, 26);
  hdr.writeUInt8(italic ? 1 : 0, 27);
  hdr.writeUInt32LE(isBold ? 700 : 400, 28);
  hdr.writeUInt16LE(0, 32);
  hdr.writeUInt16LE(0x504c, 34);

  copyOs2Metrics(ttf, hdr);
  const head = sfntTableRange(ttf, "head");
  if (head && head.length >= 12) {
    hdr.writeUInt32LE(ttf.readUInt32BE(head.offset + 8), 60);
  }
  return Buffer.concat([hdr, strings, ttf]);
}

function copyOs2Metrics(ttf: Buffer, hdr: Buffer): void {
  const os2 = sfntTableRange(ttf, "OS/2");
  if (!os2) return;
  if (os2.length >= 6) {
    const usWeightClass = ttf.readUInt16BE(os2.offset + 4);
    if (usWeightClass >= 100 && usWeightClass <= 1000) hdr.writeUInt32LE(usWeightClass, 28);
  }
  if (os2.length >= 10) hdr.writeUInt16LE(ttf.readUInt16BE(os2.offset + 8), 32);
  if (os2.length >= 42) ttf.copy(hdr, 16, os2.offset + 32, os2.offset + 42);
  if (os2.length >= 58) {
    for (let i = 0; i < 4; i += 1) {
      hdr.writeUInt32LE(ttf.readUInt32BE(os2.offset + 42 + i * 4), 36 + i * 4);
    }
  }
  if (os2.length >= 86) {
    hdr.writeUInt32LE(ttf.readUInt32BE(os2.offset + 78), 52);
    hdr.writeUInt32LE(ttf.readUInt32BE(os2.offset + 82), 56);
  }
}

/** 从 EOT 封装的 `.fntdata` 中解出内部原始 TrueType 载荷；若本身已是裸 sfnt 则原样返回。 */
export function unwrapEotToTtf(fntdata: Uint8Array): Buffer {
  const buf = Buffer.from(fntdata);
  if (buf.byteLength >= 84 && buf.readUInt16LE(34) === 0x504c) {
    const eotSize = buf.readUInt32LE(0);
    const fontDataSize = buf.readUInt32LE(4);
    const offset = eotSize - fontDataSize;
    if (offset >= 82 && offset + fontDataSize <= buf.byteLength) {
      return buf.subarray(offset, offset + fontDataSize);
    }
  }
  return buf;
}
