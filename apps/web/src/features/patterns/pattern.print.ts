import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';

const A4_WIDTH = 595.28;
const A4_HEIGHT = 841.89;
const PAGE_MARGIN = 24;
const HEADER_HEIGHT = 70;
const CONTENT_BOTTOM_GAP = 16;

type PrintPdfParams = {
  patternName: string;
  brandName?: string;
  colorSetSize?: number;
  width: number;
  height: number;
  printSheetPng: Uint8Array;
  createdAtIso?: string;
};

function formatDate(value?: string) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString();
}

function loadImageElementFromPng(bytes: Uint8Array) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const copy = new Uint8Array(bytes.length);
    copy.set(bytes);
    const blob = new Blob([copy.buffer], { type: 'image/png' });
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('PNG 图片解码失败。'));
    };
    img.src = url;
  });
}

async function splitPngIntoVerticalSlices(
  pngBytes: Uint8Array,
  maxSliceHeightPx: number,
) {
  const img = await loadImageElementFromPng(pngBytes);
  const safeSliceHeight = Math.max(64, Math.floor(maxSliceHeightPx));
  if (img.height <= safeSliceHeight) return [pngBytes.slice(0)];

  const slices: Uint8Array[] = [];
  for (let y = 0; y < img.height; y += safeSliceHeight) {
    const sliceH = Math.min(safeSliceHeight, img.height - y);
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = sliceH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('无法创建 PDF 分页画布。');
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img, 0, y, img.width, sliceH, 0, 0, img.width, sliceH);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('生成分页 PNG 失败。');
    slices.push(new Uint8Array(await blob.arrayBuffer()));
  }
  return slices;
}

function drawPageHeader(
  page: PDFPage,
  font: PDFFont,
  fontBold: PDFFont,
  params: {
    title: string;
    subtitle: string;
    exportedAt?: string;
    pageNo: number;
    totalPages: number;
  },
) {
  page.drawText(params.title, {
    x: PAGE_MARGIN,
    y: A4_HEIGHT - PAGE_MARGIN - 20,
    size: 16,
    font: fontBold,
    color: rgb(0.1, 0.1, 0.1),
  });
  page.drawText(params.subtitle, {
    x: PAGE_MARGIN,
    y: A4_HEIGHT - PAGE_MARGIN - 38,
    size: 10,
    font,
    color: rgb(0.25, 0.25, 0.25),
  });
  if (params.exportedAt) {
    page.drawText(`导出时间：${params.exportedAt}`, {
      x: PAGE_MARGIN,
      y: A4_HEIGHT - PAGE_MARGIN - 52,
      size: 9,
      font,
      color: rgb(0.4, 0.4, 0.4),
    });
  }
  page.drawText(`第 ${params.pageNo} / ${params.totalPages} 页`, {
    x: A4_WIDTH - PAGE_MARGIN - 88,
    y: A4_HEIGHT - PAGE_MARGIN - 20,
    size: 10,
    font,
    color: rgb(0.35, 0.35, 0.35),
  });
}

export async function createPatternPrintPdf(params: PrintPdfParams) {
  const probe = await PDFDocument.create();
  const probeImg = await probe.embedPng(params.printSheetPng);
  const imgW = probeImg.width;
  const availableW = A4_WIDTH - PAGE_MARGIN * 2;
  const availableH = A4_HEIGHT - PAGE_MARGIN * 2 - HEADER_HEIGHT - CONTENT_BOTTOM_GAP;
  const scale = Math.min(availableW / imgW, 1);
  const maxSliceHeightPx = Math.max(128, Math.floor(availableH / Math.max(0.0001, scale)));
  const slices = await splitPngIntoVerticalSlices(params.printSheetPng, maxSliceHeightPx);

  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const exportedAt = formatDate(params.createdAtIso ?? new Date().toISOString());

  const brandPart = params.brandName
    ? params.colorSetSize
      ? `${params.brandName} (${params.colorSetSize})`
      : params.brandName
    : '';
  const title = brandPart || params.patternName;
  const subtitle = `${params.patternName}  |  ${params.width} x ${params.height}`;

  for (let i = 0; i < slices.length; i++) {
    const page = pdfDoc.addPage([A4_WIDTH, A4_HEIGHT]);
    drawPageHeader(page, font, fontBold, {
      title,
      subtitle,
      exportedAt,
      pageNo: i + 1,
      totalPages: slices.length,
    });

    const embedded = await pdfDoc.embedPng(slices[i]);
    const drawW = Math.min(availableW, embedded.width * scale);
    const drawH = Math.min(availableH, embedded.height * scale);
    const x = PAGE_MARGIN + (availableW - drawW) / 2;
    const y = PAGE_MARGIN + CONTENT_BOTTOM_GAP + (availableH - drawH) / 2;
    page.drawImage(embedded, { x, y, width: drawW, height: drawH });
  }

  return pdfDoc.save();
}
