// Runnable check for the PDF writer — `npx tsx src/pdf/PdfDoc.selfcheck.ts` from packages/client.
// Every xref offset lands on its object, text is escaped and WinAnsi-encoded, wrapping holds its width,
// and a JPEG's size is read from its header.
import assert from 'node:assert';
import { PdfDoc } from './PdfDoc.ts';

const doc = new PdfDoc();
doc.text('Hello (world) \\ — “quoted” ✨', 40, 40, { size: 12, font: 'heading' });
const lines = doc.wrap('The quick brown fox jumps over the lazy dog again and again', 100, 10);
assert.ok(lines.length > 1 && lines.every((l) => doc.textWidth(l, 10) <= 100), 'wrapped lines fit');
doc.rect(10, 10, 50, 20, { fill: [0.9, 0.9, 0.9] });
doc.circle(100, 100, 4);
// Smallest JPEG header: SOI, then a SOF0 for a 3×2 RGB image.
const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x02, 0x00, 0x03, 0x03, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
assert.ok(doc.jpeg(jpeg, 0, 0, 30, 30), 'jpeg accepted');
assert.ok(!doc.jpeg(Uint8Array.from([0x89, 0x50]), 0, 0, 30, 30), 'png refused');
doc.addPage();
doc.text('Page two', 40, 40);

const bytes = doc.toBytes();
const pdf = Array.from(bytes, (b) => String.fromCharCode(b)).join('');
assert.ok(pdf.startsWith('%PDF-1.4') && pdf.endsWith('%%EOF\n'));
assert.ok(pdf.includes('(Hello \\(world\\) \\\\ \x97 \x93quoted\x94 ?) Tj'), 'escaped + WinAnsi');
assert.ok(pdf.includes('/Width 3 /Height 2'), 'jpeg size read');
assert.ok(pdf.includes('/Count 2'), 'two pages');

const xrefAt = Number(pdf.match(/startxref\n(\d+)/)![1]);
assert.ok(pdf.startsWith('xref', xrefAt), 'startxref points at xref');
const offsets = [...pdf.slice(xrefAt).matchAll(/(\d{10}) 00000 n /g)].map((m) => Number(m[1]));
offsets.forEach((o, i) => assert.ok(pdf.startsWith(`${i + 1} 0 obj`, o), `object ${i + 1} offset`));
for (const m of pdf.matchAll(/\/Length (\d+) >>\nstream\n/g)) {
  const start = m.index! + m[0].length;
  assert.ok(pdf.startsWith('\nendstream', start + Number(m[1])), 'stream length exact');
}
console.log('PdfDoc selfcheck ok');
