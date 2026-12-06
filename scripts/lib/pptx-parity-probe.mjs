/**
 * 构造确定性的 4 页 Clean-Room PPTD 探针工程，用于验证：
 * 1) 随仓打包的 SIL OFL 1.1 中英文字体 EOT 嵌入与零系统回退；
 * 2) ImageElement.cropShape=roundRect 显式圆角 adjustments 导出一致性；
 * 3) theme.chartChrome 自定义网格线/刻度线/轴脊与单序列横向条形图逐点配色；
 * 4) 原生表格、折线图圆形节点、负号 U+2212 与基础图形对齐。
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { createEmptyProject, listComposedPage, saveProject } from "@open-slidestudio/pptd-v2";

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const tag = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([tag, data])), 0);
  return Buffer.concat([len, tag, data, crc]);
}

/** 生成不依赖外部网络的 240x160 确定性渐变条纹 PNG，用于检验图片裁切与圆角。 */
function buildProbePng(width = 240, height = 160) {
  const stride = width * 3 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * stride;
    raw[row] = 0;
    for (let x = 0; x < width; x += 1) {
      const band = Math.floor(x / 40) % 2 === 0;
      const off = row + 1 + x * 3;
      raw[off] = band ? 191 : Math.round(32 + (x / width) * 60);
      raw[off + 1] = band ? 57 : Math.round(78 + (y / height) * 70);
      raw[off + 2] = band ? 17 : Math.round(108 + (y / height) * 80);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function coverPage() {
  return {
    pageType: "cover",
    background: { type: "solid", color: "#18181B" },
    elements: [
      {
        elementId: "cover-rail",
        elementType: "shape",
        shapeName: "rect",
        bounds: [56, 54, 4, 432],
        fill: { type: "solid", color: "#E8663C" },
      },
      {
        elementId: "cover-kicker",
        elementType: "text",
        bounds: [84, 72, 420, 28],
        content: {
          text: "PARITY PROBE // CLEAN-ROOM 2027",
          fontSize: 11,
          bold: false,
          color: "#B5B2AA",
          fontFamily: { latin: "Maple Mono", ea: "Noto Sans SC" },
          lineHeight: 1.25,
          letterSpacing: 1,
        },
      },
      {
        elementId: "cover-title",
        elementType: "text",
        bounds: [84, 148, 430, 148],
        content: {
          text: "澄音声学导出基线",
          fontSize: 44,
          bold: true,
          color: "#FCFBF9",
          fontFamily: { latin: "Inter", ea: "Noto Sans SC Black" },
          lineHeight: 1.18,
        },
      },
      {
        elementId: "cover-lead",
        elementType: "text",
        bounds: [84, 316, 420, 72],
        content: {
          text: "Architecture of quiet rooms · 净降 −42 dB",
          fontSize: 16,
          bold: false,
          color: "#B5B2AA",
          fontFamily: { latin: "Unna", ea: "Noto Serif SC" },
          lineHeight: 1.5,
        },
      },
      {
        elementId: "cover-photo-round",
        elementType: "image",
        src: "media/probe.png",
        bounds: [548, 120, 356, 280],
        fit: { mode: "fill" },
        crop: { left: 0.05, top: 0.05, right: 0.05, bottom: 0.05 },
        cropShape: { shapeName: "roundRect", adjustments: [9091] },
      },
    ],
  };
}

function chartsLightPage() {
  return {
    pageType: "content",
    background: { type: "solid", color: "#F8F7F4" },
    elements: [
      {
        elementId: "s2-head",
        elementType: "text",
        bounds: [56, 42, 620, 48],
        content: {
          text: "Editorial Charts Match LibreOffice",
          fontSize: 28,
          bold: true,
          color: "#18181B",
          fontFamily: { latin: "Playfair Display", ea: "Noto Serif SC" },
          lineHeight: 1.15,
        },
      },
      {
        elementId: "s2-kpi",
        elementType: "text",
        bounds: [720, 34, 184, 64],
        content: {
          text: "99.4%",
          fontSize: 52,
          bold: true,
          color: "#BF3911",
          fontFamily: { latin: "Barlow Condensed", ea: "Noto Sans SC" },
          lineHeight: 1.08,
          align: ["right", "top"],
        },
      },
      {
        elementId: "s2-col-chart",
        elementType: "chart",
        bounds: [56, 128, 412, 352],
        data: {
          cols: ["Quarter", "Prior", "Current"],
          rows: [
            ["Q1", 42, 54],
            ["Q2", 48, 63],
            ["Q3", 51, 72],
            ["Q4", 58, 86],
          ],
        },
        series: [
          { type: "bar", name: "Prior", encode: { x: "Quarter", y: "Prior" }, color: "#C4C0B6" },
          { type: "bar", name: "Current", encode: { x: "Quarter", y: "Current" }, color: "#18181B" },
        ],
        labels: true,
        legend: false,
      },
      {
        elementId: "s2-line-chart",
        elementType: "chart",
        bounds: [492, 128, 412, 352],
        data: {
          cols: ["Band", "Abs"],
          rows: [
            ["125Hz", 0.72],
            ["250Hz", 0.88],
            ["500Hz", 0.96],
            ["1kHz", 0.98],
          ],
        },
        series: [{ type: "line", name: "NRC", encode: { x: "Band", y: "Abs" }, color: "#BF3911" }],
        labels: true,
        legend: false,
      },
    ],
  };
}

function darkHbarPage() {
  return {
    pageType: "content",
    background: { type: "solid", color: "#0B241E" },
    elements: [
      {
        elementId: "s3-title",
        elementType: "text",
        bounds: [56, 44, 720, 44],
        content: {
          text: "单序列横向条形图逐点配色与底轴校验",
          fontSize: 24,
          bold: true,
          color: "#F4F6F1",
          fontFamily: { latin: "Space Grotesk", ea: "Noto Sans SC" },
          lineHeight: 1.2,
        },
      },
      {
        elementId: "s3-hbar",
        elementType: "chart",
        bounds: [56, 120, 848, 360],
        data: {
          cols: ["Corridor", "GW"],
          rows: [
            ["North Link", 5.8],
            ["Baltic HVDC", 4.1],
            ["Alpine Ring", 2.9],
            ["Coastal", 1.4],
          ],
        },
        series: [{ type: "bar", name: "Queue GW", encode: { x: "GW", y: "Corridor" } }],
        colors: ["#F26D4B", "#A8E64A", "#A8E64A", "#8AA39B"],
        labels: true,
        legend: false,
      },
    ],
  };
}

function tableAndFacesPage() {
  return {
    pageType: "content",
    background: { type: "solid", color: "#FAF8F4" },
    elements: [
      {
        elementId: "s4-title",
        elementType: "text",
        bounds: [56, 42, 640, 42],
        content: {
          text: "原生表格与双语字族嵌入检验",
          fontSize: 24,
          bold: true,
          color: "#13294B",
          fontFamily: { latin: "IBM Plex Sans", ea: "Noto Sans SC" },
          lineHeight: 1.2,
        },
      },
      {
        elementId: "s4-table",
        elementType: "table",
        bounds: [56, 118, 848, 224],
        columnWidths: [0.36, 0.22, 0.22, 0.2],
        rows: [
          [
            { text: "指标项", bold: true, color: "#FAF8F4", backgroundColor: "#13294B" },
            { text: "2025 实际", bold: true, color: "#FAF8F4", backgroundColor: "#13294B" },
            { text: "2026 实际", bold: true, color: "#FAF8F4", backgroundColor: "#13294B" },
            { text: "同比变动", bold: true, color: "#FAF8F4", backgroundColor: "#13294B" },
          ],
          [
            { text: "交付周期 (天)", bold: false, color: "#111827", backgroundColor: "#FAF8F4" },
            { text: "24.0", bold: false, color: "#111827", backgroundColor: "#FAF8F4" },
            { text: "18.0", bold: true, color: "#111827", backgroundColor: "#FAF8F4" },
            { text: "−25.0%", bold: true, color: "#1E6073", backgroundColor: "#FAF8F4" },
          ],
          [
            { text: "单位碳排 (kg)", bold: false, color: "#111827", backgroundColor: "#EFECE4" },
            { text: "42.0", bold: false, color: "#111827", backgroundColor: "#EFECE4" },
            { text: "16.0", bold: true, color: "#111827", backgroundColor: "#EFECE4" },
            { text: "−61.9%", bold: true, color: "#8C1D40", backgroundColor: "#EFECE4" },
          ],
        ],
      },
      {
        elementId: "s4-wenkai",
        elementType: "text",
        bounds: [56, 384, 520, 48],
        content: {
          text: "霞鹜文楷：守正致远，声学空间与材料秩序。",
          fontSize: 15,
          bold: false,
          color: "#424D5C",
          fontFamily: { latin: "Inter", ea: "LXGW WenKai Lite" },
          lineHeight: 1.45,
        },
      },
      {
        elementId: "s4-smiley",
        elementType: "text",
        bounds: [56, 444, 520, 42],
        content: {
          text: "得意黑：2027 旗舰声学展厅",
          fontSize: 16,
          bold: false,
          color: "#8C1D40",
          fontFamily: { latin: "Inter", ea: "Smiley Sans" },
          lineHeight: 1.35,
        },
      },
      {
        elementId: "s4-sharp-roundrect",
        elementType: "shape",
        shapeName: "roundRect",
        adjustments: [0],
        bounds: [648, 384, 256, 92],
        fill: { type: "solid", color: "#13294B" },
      },
    ],
  };
}

/** 在指定空目录写入 4 页 Clean-Room 探针 PPTD 工程并返回目录路径。 */
export function writeCleanRoomParityProbe(rootDir) {
  fs.mkdirSync(path.join(rootDir, "media"), { recursive: true });
  fs.writeFileSync(path.join(rootDir, "media/probe.png"), buildProbePng());
  const project = createEmptyProject(rootDir, { title: "SlideStudio Parity Probe" });
  project.presentation.theme = {
    neutralChrome: true,
    textStyles: {
      body: { fontFamily: { latin: "Inter", ea: "Noto Sans SC" } },
    },
    chartChrome: {
      ink: { light: "#484A50", dark: "#BDD0C8" },
      grid: { light: "#D9D5CC", dark: "#244F44" },
      axisLineVisible: false,
      tickMarks: "none",
    },
  };
  listComposedPage(project, "pages/01_cover.page", coverPage());
  listComposedPage(project, "pages/02_charts.page", chartsLightPage());
  listComposedPage(project, "pages/03_hbar.page", darkHbarPage());
  listComposedPage(project, "pages/04_table.page", tableAndFacesPage());
  saveProject(project);
  return rootDir;
}

/** 轻量读取标准 PKZIP（store/deflate）中匹配正则的条目，避免脚本层直接引入未声明的 jszip。 */
export function readZipEntriesMatching(zipBytes, pattern) {
  const buf = Buffer.isBuffer(zipBytes) ? zipBytes : Buffer.from(zipBytes);
  const minEocd = Math.max(0, buf.length - 65557);
  let eocd = -1;
  for (let i = buf.length - 22; i >= minEocd; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("invalid ZIP archive: EOCD header not found");
  const count = buf.readUInt16LE(eocd + 10);
  let pos = buf.readUInt32LE(eocd + 16);
  const out = [];
  for (let i = 0; i < count; i += 1) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) throw new Error(`invalid ZIP central directory at ${pos}`);
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOffset = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");
    pos += 46 + nameLen + extraLen + commentLen;
    if (!pattern.test(name)) continue;
    if (buf.readUInt32LE(localOffset) !== 0x04034b50) throw new Error(`invalid ZIP local header for ${name}`);
    const dataStart = localOffset + 30 + buf.readUInt16LE(localOffset + 26) + buf.readUInt16LE(localOffset + 28);
    const raw = buf.subarray(dataStart, dataStart + compSize);
    if (method !== 0 && method !== 8) throw new Error(`unsupported ZIP compression method ${method} for ${name}`);
    out.push({ name, data: method === 0 ? Buffer.from(raw) : zlib.inflateRawSync(raw) });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
