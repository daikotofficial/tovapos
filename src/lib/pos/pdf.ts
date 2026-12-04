function pdfEscape(value: string): string {
  return value
    .replace(/[^\x20-\x7E]/g, '')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function pdfText(value: string, x: number, y: number, font: string, size: number, color: string) {
  return ['BT', `${color} rg`, `/${font} ${size} Tf`, `${x.toFixed(2)} ${y.toFixed(2)} Td`, `(${pdfEscape(value)}) Tj`, 'ET'].join('\n');
}

function truncate(value: string, maxChars: number): string {
  if (value.length <= maxChars) return value;
  return maxChars <= 3 ? value.slice(0, maxChars) : `${value.slice(0, maxChars - 3)}...`;
}

export function downloadTabularPdf({
  filename,
  businessName,
  title,
  scopeLabel,
  generatedAt,
  headers,
  rows,
}: {
  filename: string;
  businessName: string;
  title: string;
  scopeLabel: string;
  generatedAt: string;
  headers: string[];
  rows: string[][];
}): void {
  const pageWidth = 842;
  const pageHeight = 595;
  const margin = 28;
  const tableWidth = pageWidth - margin * 2;
  const rowHeight = 20;
  const tableTop = 438;
  const fontSize = headers.length > 11 ? 5.8 : headers.length > 8 ? 6.6 : 7.5;
  const colWidth = tableWidth / Math.max(1, headers.length);
  const maxChars = Math.max(5, Math.floor((colWidth - 8) / (fontSize * 0.48)));
  const rowsPerPage = Math.max(1, Math.floor((tableTop - 54) / rowHeight) - 1);
  const pages = Array.from({ length: Math.max(1, Math.ceil(rows.length / rowsPerPage)) }, (_, index) => rows.slice(index * rowsPerPage, (index + 1) * rowsPerPage));
  const objects: string[] = [];
  const addObject = (body: string) => { objects.push(body); return objects.length; };
  const fontId = addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const boldFontId = addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');
  const pageIds: number[] = [];
  const contentIds: number[] = [];

  pages.forEach((pageRows, pageIndex) => {
    const commands = [
      '0.99 1 0.99 rg', `0 0 ${pageWidth} ${pageHeight} re f`,
      pdfText(businessName || 'TOVAPOS', margin, 558, 'F2', 17, '0.02 0.08 0.07'),
      pdfText(title, margin, 535, 'F2', 12, '0.05 0.24 0.21'),
      pdfText(`Scope: ${scopeLabel}`, margin, 516, 'F1', 8, '0.28 0.35 0.33'),
      pdfText(`Generated: ${generatedAt}`, margin + 220, 516, 'F1', 8, '0.28 0.35 0.33'),
      pdfText(`Page ${pageIndex + 1} of ${pages.length}`, pageWidth - margin - 72, 24, 'F1', 7, '0.38 0.45 0.43'),
      pdfText('Powered by DAIKOT', margin, 24, 'F2', 7, '0.05 0.58 0.52'),
    ];
    const drawCell = (value: string, colIndex: number, y: number, fill: string, header = false) => {
      const x = margin + colIndex * colWidth;
      commands.push(fill, `${x.toFixed(2)} ${(y - rowHeight).toFixed(2)} ${colWidth.toFixed(2)} ${rowHeight} re f`, '0.78 0.86 0.83 RG', `${x.toFixed(2)} ${(y - rowHeight).toFixed(2)} ${colWidth.toFixed(2)} ${rowHeight} re S`, pdfText(truncate(String(value), maxChars), x + 4, y - 13, header ? 'F2' : 'F1', fontSize, header ? '1 1 1' : '0.07 0.12 0.11'));
    };
    headers.forEach((header, index) => drawCell(header, index, tableTop, '0.05 0.58 0.52 rg', true));
    pageRows.forEach((row, rowIndex) => headers.forEach((_, colIndex) => drawCell(row[colIndex] ?? '', colIndex, tableTop - rowHeight * (rowIndex + 1), rowIndex % 2 === 0 ? '1 1 1 rg' : '0.96 0.98 0.97 rg')));
    if (rows.length === 0) {
      commands.push('1 1 1 rg', `${margin} ${tableTop - rowHeight * 3} ${tableWidth} ${rowHeight * 2} re f`, '0.78 0.86 0.83 RG', `${margin} ${tableTop - rowHeight * 3} ${tableWidth} ${rowHeight * 2} re S`, pdfText('No records for this report.', margin + 10, tableTop - 50, 'F1', 9, '0.07 0.12 0.11'));
    }
    const text = commands.join('\n');
    contentIds.push(addObject(`<< /Length ${text.length} >>\nstream\n${text}\nendstream`));
  });

  pages.forEach((_, index) => pageIds.push(addObject(`<< /Type /Page /Parent ${objects.length + pages.length + 1} 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 ${fontId} 0 R /F2 ${boldFontId} 0 R >> >> /Contents ${contentIds[index]} 0 R >>`)));
  const pagesId = addObject(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`);
  const catalogId = addObject(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object, index) => { offsets.push(pdf.length); pdf += `${index + 1} 0 obj\n${object}\nendobj\n`; });
  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  offsets.slice(1).forEach((offset) => { pdf += `${String(offset).padStart(10, '0')} 00000 n \n`; });
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  const blob = new Blob([pdf], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
