// A small PDF writer: pages, text, lines, boxes, circles and JPEG images. Nothing in here knows what it's
// drawing — layouts (pdf/characterSheetPdf.ts) call it. Coordinates are points from the page's TOP-left
// (y grows down), converted to PDF's bottom-left on write.
//
// Fonts are the PDF standard set, so no font files ship: text is WinAnsi (Latin-1 plus curly quotes and
// dashes) — anything else prints as "?". ponytail: embed a TTF subset if names in other scripts matter.

export type PdfFont = 'regular' | 'bold' | 'italic' | 'heading';
export type Rgb = [number, number, number];

interface TextOpts {
  size?: number;
  font?: PdfFont;
  color?: Rgb;
  align?: 'left' | 'center' | 'right';
  /** Wraps onto further lines past this width. */
  maxWidth?: number;
  /** Line spacing as a multiple of size. */
  leading?: number;
}

interface ShapeOpts {
  stroke?: Rgb | null;
  fill?: Rgb | null;
  lineWidth?: number;
}

const FONTS: Record<PdfFont, { ref: string; base: string }> = {
  regular: { ref: 'F1', base: 'Helvetica' },
  bold: { ref: 'F2', base: 'Helvetica-Bold' },
  italic: { ref: 'F3', base: 'Helvetica-Oblique' },
  heading: { ref: 'F4', base: 'Times-Bold' },
};

// Helvetica glyph widths (1/1000 em) for ASCII 32–126, from its AFM. ponytail: bold and Times are measured
// with these too (bold scaled up) — close enough to wrap and centre; carry their own tables if text clips.
const HELVETICA = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

// Unicode → WinAnsi for the characters above Latin-1 that WinAnsi does carry.
const WIN_ANSI: Record<string, number> = {
  '€': 0x80, '‚': 0x82, '„': 0x84, '…': 0x85, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '™': 0x99,
};

function toWinAnsi(text: string): string {
  let out = '';
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    if (ch === '−') out += '-';
    else if (WIN_ANSI[ch] !== undefined) out += String.fromCharCode(WIN_ANSI[ch]);
    else if (code >= 0x20 && code <= 0xff && !(code >= 0x7f && code < 0xa0)) out += ch;
    else out += '?';
  }
  return out;
}

function escapePdf(s: string): string {
  return s.replace(/[\\()]/g, (c) => `\\${c}`);
}

const num = (n: number) => (Math.round(n * 100) / 100).toString();
const rgb = ([r, g, b]: Rgb) => `${num(r)} ${num(g)} ${num(b)}`;

interface JpegInfo { width: number; height: number; components: number }

/** Width, height and colour channels from a JPEG's SOF marker, or null when it isn't a JPEG. */
function jpegInfo(bytes: Uint8Array): JpegInfo | null {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) return null;
    const marker = bytes[i + 1]!;
    const len = (bytes[i + 2]! << 8) | bytes[i + 3]!;
    // SOF0–SOF15, minus DHT (C4), JPG (C8) and DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: (bytes[i + 5]! << 8) | bytes[i + 6]!, width: (bytes[i + 7]! << 8) | bytes[i + 8]!, components: bytes[i + 9]! };
    }
    i += 2 + len;
  }
  return null;
}

export class PdfDoc {
  readonly width: number;
  readonly height: number;
  private pages: string[][] = [];
  private images: { bytes: Uint8Array; info: JpegInfo }[] = [];

  /** A4 portrait by default. */
  constructor(width = 595.28, height = 841.89) {
    this.width = width;
    this.height = height;
    this.addPage();
  }

  addPage(): void {
    this.pages.push([]);
  }

  private get ops(): string[] {
    return this.pages[this.pages.length - 1]!;
  }

  textWidth(text: string, size = 10, font: PdfFont = 'regular'): number {
    let w = 0;
    for (const ch of toWinAnsi(text)) {
      const c = ch.charCodeAt(0);
      w += c >= 32 && c <= 126 ? HELVETICA[c - 32]! : 556;
    }
    return (w * size * (font === 'bold' || font === 'heading' ? 1.06 : 1)) / 1000;
  }

  /** Splits on spaces into lines no wider than maxWidth (a word longer than the line gets its own). */
  wrap(text: string, maxWidth: number, size = 10, font: PdfFont = 'regular'): string[] {
    const lines: string[] = [];
    for (const para of text.split('\n')) {
      let line = '';
      for (const word of para.split(/\s+/).filter(Boolean)) {
        const next = line ? `${line} ${word}` : word;
        if (line && this.textWidth(next, size, font) > maxWidth) {
          lines.push(line);
          line = word;
        } else line = next;
      }
      lines.push(line);
    }
    return lines;
  }

  /** Draws text with its top at y; returns the y just below the last line. */
  text(text: string, x: number, y: number, opts: TextOpts = {}): number {
    const { size = 10, font = 'regular', color = [0, 0, 0], align = 'left', maxWidth, leading = 1.2 } = opts;
    const lines = maxWidth ? this.wrap(text, maxWidth, size, font) : [text];
    lines.forEach((line, i) => {
      const w = this.textWidth(line, size, font);
      const lx = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
      // Baseline sits ~0.8em under the line's top.
      const by = this.height - (y + i * size * leading + size * 0.8);
      this.ops.push(`BT /${FONTS[font].ref} ${num(size)} Tf ${rgb(color)} rg ${num(lx)} ${num(by)} Td (${escapePdf(toWinAnsi(line))}) Tj ET`);
    });
    return y + lines.length * size * leading;
  }

  line(x1: number, y1: number, x2: number, y2: number, { stroke = [0, 0, 0], lineWidth = 0.75 }: ShapeOpts = {}): void {
    if (!stroke) return;
    this.ops.push(`${num(lineWidth)} w ${rgb(stroke)} RG ${num(x1)} ${num(this.height - y1)} m ${num(x2)} ${num(this.height - y2)} l S`);
  }

  rect(x: number, y: number, w: number, h: number, opts: ShapeOpts = {}): void {
    this.ops.push(`${this.paint(opts)}${num(x)} ${num(this.height - y - h)} ${num(w)} ${num(h)} re ${this.paintOp(opts)}`);
  }

  /** A circle centred on (cx, cy) — four Bézier quarters. */
  circle(cx: number, cy: number, r: number, opts: ShapeOpts = {}): void {
    const k = r * 0.5523;
    const y = this.height - cy;
    const p = (a: number, b: number) => `${num(a)} ${num(b)}`;
    this.ops.push(
      `${this.paint(opts)}${p(cx + r, y)} m ` +
      `${p(cx + r, y + k)} ${p(cx + k, y + r)} ${p(cx, y + r)} c ` +
      `${p(cx - k, y + r)} ${p(cx - r, y + k)} ${p(cx - r, y)} c ` +
      `${p(cx - r, y - k)} ${p(cx - k, y - r)} ${p(cx, y - r)} c ` +
      `${p(cx + k, y - r)} ${p(cx + r, y - k)} ${p(cx + r, y)} c ${this.paintOp(opts)}`,
    );
  }

  /** Draws a JPEG scaled to fit inside the box, centred. Returns false (nothing drawn) when it isn't a JPEG. */
  jpeg(bytes: Uint8Array, x: number, y: number, w: number, h: number): boolean {
    const info = jpegInfo(bytes);
    if (!info) return false;
    this.images.push({ bytes, info });
    const scale = Math.min(w / info.width, h / info.height);
    const dw = info.width * scale;
    const dh = info.height * scale;
    const dx = x + (w - dw) / 2;
    const dy = this.height - (y + (h - dh) / 2) - dh;
    this.ops.push(`q ${num(dw)} 0 0 ${num(dh)} ${num(dx)} ${num(dy)} cm /Im${this.images.length} Do Q`);
    return true;
  }

  private paint({ stroke = [0, 0, 0], fill = null, lineWidth = 0.75 }: ShapeOpts): string {
    return `${num(lineWidth)} w ${stroke ? `${rgb(stroke)} RG ` : ''}${fill ? `${rgb(fill)} rg ` : ''}`;
  }

  private paintOp({ stroke = [0, 0, 0], fill = null }: ShapeOpts): string {
    return stroke && fill ? 'B' : fill ? 'f' : stroke ? 'S' : 'n';
  }

  /** The finished file. Every byte is kept as one char (0–255) until the end, so offsets are string lengths. */
  toBytes(): Uint8Array {
    const objects: string[] = [];
    // push returns the new length — the object's 1-based id.
    const add = (body: string) => objects.push(body);
    const stream = (dict: string, data: string) => `<< ${dict} /Length ${data.length} >>\nstream\n${data}\nendstream`;

    add('<< /Type /Catalog /Pages 2 0 R >>');
    add(''); // Pages — filled in once the page ids are known.
    const fontIds = Object.values(FONTS).map((f) => add(`<< /Type /Font /Subtype /Type1 /BaseFont /${f.base} /Encoding /WinAnsiEncoding >>`));
    const imageIds = this.images.map(({ bytes, info }) => {
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      const space = info.components === 1 ? '/DeviceGray' : info.components === 4 ? '/DeviceCMYK' : '/DeviceRGB';
      return add(stream(`/Type /XObject /Subtype /Image /Width ${info.width} /Height ${info.height} /ColorSpace ${space} /BitsPerComponent 8 /Filter /DCTDecode`, bin));
    });
    const fonts = Object.values(FONTS).map((f, i) => `/${f.ref} ${fontIds[i]} 0 R`).join(' ');
    const xobjects = imageIds.map((id, i) => `/Im${i + 1} ${id} 0 R`).join(' ');
    const pageIds = this.pages.map((ops) => {
      const contents = add(stream('', ops.join('\n')));
      return add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(this.width)} ${num(this.height)}] /Contents ${contents} 0 R ` +
        `/Resources << /Font << ${fonts} >>${xobjects ? ` /XObject << ${xobjects} >>` : ''} >> >>`);
    });
    objects[1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

    let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
    const offsets = objects.map((body, i) => {
      const at = out.length;
      out += `${i + 1} 0 obj\n${body}\nendobj\n`;
      return at;
    });
    const xref = out.length;
    out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
    out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return Uint8Array.from(out, (ch) => ch.charCodeAt(0));
  }

  toBlob(): Blob {
    return new Blob([this.toBytes() as BlobPart], { type: 'application/pdf' });
  }
}
