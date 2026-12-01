import type { InventoryItem, StockStatus } from './types';
import { computeProfitMargin, computeStockStatus } from './stock';

export const BULK_PRODUCT_COLUMNS = [
  { key: 'name', label: 'Product Name *', required: true },
  { key: 'genericName', label: 'Brand / Description *', required: true },
  { key: 'sku', label: 'SKU / Barcode / QR Code *', required: true },
  { key: 'barcode', label: 'Barcode', required: false },
  { key: 'category', label: 'Category *', required: true },
  { key: 'batchLot', label: 'Batch / Lot', required: false },
  { key: 'currentQty', label: 'Current Qty *', required: true },
  { key: 'reorderLevel', label: 'Reorder Level *', required: true },
  { key: 'maxStock', label: 'Max Stock Capacity', required: false },
  { key: 'unitCost', label: 'Unit Cost *', required: true },
  { key: 'sellingPrice', label: 'Selling Price *', required: true },
  { key: 'expiryDate', label: 'Expiry Date', required: false },
  { key: 'manufactureDate', label: 'Manufacture Date', required: false },
  { key: 'supplier', label: 'Supplier', required: false },
  { key: 'supplierPhone', label: 'Supplier Phone', required: false },
  { key: 'supplierInvoiceNumber', label: 'Invoice Number', required: false },
  { key: 'unitOfMeasurement', label: 'Unit of Measurement', required: false },
  { key: 'productStatus', label: 'Product Status', required: false },
  { key: 'requiresApproval', label: 'Requires Approval', required: false },
  { key: 'isControlled', label: 'Controlled Product', required: false },
  { key: 'discountType', label: 'Discount Type', required: false },
  { key: 'discountValue', label: 'Discount Value', required: false },
  { key: 'taxApplicable', label: 'Tax Applicable', required: false },
  { key: 'taxId', label: 'Tax ID', required: false },
  { key: 'taxRate', label: 'Tax Rate (%)', required: false },
  { key: 'taxMode', label: 'VAT Pricing Mode', required: false },
  { key: 'packPricingEnabled', label: 'Pack / Carton Pricing Enabled', required: false },
  { key: 'packPrice', label: 'Pack / Carton Price', required: false },
  { key: 'packQuantity', label: 'Pieces per Pack / Carton', required: false },
  { key: 'packUnit', label: 'Pack / Carton Unit', required: false },
  { key: 'location', label: 'Location', required: false },
  { key: 'lastRestocked', label: 'Last Restocked', required: false },
] as const;

type BulkKey = (typeof BULK_PRODUCT_COLUMNS)[number]['key'];
export type BulkProductRow = Partial<Record<BulkKey, string>> & { rowNumber: number };

const requiredKeys = BULK_PRODUCT_COLUMNS.filter((column) => column.required).map(
  (column) => column.key
);

function text(value: unknown): string {
  return String(value ?? '').trim();
}

function numberValue(value: string, label: string, rowNumber: number, minimum = 0): number {
  const parsed = Number(value.replace(/,/g, '').trim());
  if (!Number.isFinite(parsed) || parsed < minimum) {
    throw new Error(
      `Row ${rowNumber}: ${label} must be a number ${minimum > 0 ? `greater than or equal to ${minimum}` : 'equal to or greater than 0'}.`
    );
  }
  return parsed;
}

function dateValue(value: string, label: string, rowNumber: number, fallback = ''): string {
  const normalized = text(value);
  if (!normalized) return fallback;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
    throw new Error(`Row ${rowNumber}: ${label} must use YYYY-MM-DD format.`);
  }
  const date = new Date(`${normalized}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== normalized) {
    throw new Error(`Row ${rowNumber}: ${label} is not a valid date.`);
  }
  return normalized;
}

function booleanValue(value: string, label: string, rowNumber: number, fallback = false): boolean {
  const normalized = text(value).toLowerCase();
  if (!normalized) return fallback;
  if (['yes', 'true', '1'].includes(normalized)) return true;
  if (['no', 'false', '0'].includes(normalized)) return false;
  throw new Error(`Row ${rowNumber}: ${label} must be Yes or No.`);
}

export function validateBulkHeaders(headers: string[]): string[] {
  const expected = BULK_PRODUCT_COLUMNS.map((column) => column.label);
  const normalized = headers.map((header) => header.trim().toLowerCase());
  const missing = expected.filter((header) => !normalized.includes(header.toLowerCase()));
  if (missing.length) return [`Missing column(s): ${missing.join(', ')}`];
  return [];
}

export function rowToInventoryItem(
  row: BulkProductRow,
  existingIds = new Set<string>()
): InventoryItem {
  const rowNumber = row.rowNumber;
  for (const key of requiredKeys) {
    if (!text(row[key]))
      throw new Error(
        `Row ${rowNumber}: ${BULK_PRODUCT_COLUMNS.find((column) => column.key === key)?.label.replace(' *', '')} is required.`
      );
  }
  const name = text(row.name);
  const genericName = text(row.genericName);
  const sku = text(row.sku);
  const barcode = text(row.barcode) || sku;
  const currentQty = numberValue(text(row.currentQty), 'Current Qty', rowNumber, 1);
  const reorderLevel = numberValue(text(row.reorderLevel), 'Reorder Level', rowNumber, 1);
  const unitCost = numberValue(text(row.unitCost), 'Unit Cost', rowNumber, 0.01);
  const sellingPrice = numberValue(text(row.sellingPrice), 'Selling Price', rowNumber, 0.01);
  const expiryDate = dateValue(text(row.expiryDate), 'Expiry Date', rowNumber, '2099-12-31');
  const manufactureDate = dateValue(text(row.manufactureDate), 'Manufacture Date', rowNumber);
  const productStatus = text(row.productStatus).toLowerCase() || 'active';
  const discountType = text(row.discountType).toLowerCase() || 'none';
  const taxMode = text(row.taxMode).toLowerCase() || 'exclusive';
  const packUnit = text(row.packUnit).toLowerCase() === 'carton' ? 'carton' : 'pack';
  if (!['active', 'inactive'].includes(productStatus))
    throw new Error(`Row ${rowNumber}: Product Status must be Active or Inactive.`);
  if (!['none', 'percentage', 'fixed'].includes(discountType))
    throw new Error(`Row ${rowNumber}: Discount Type must be None, Percentage, or Fixed.`);
  if (!['inclusive', 'exclusive'].includes(taxMode))
    throw new Error(`Row ${rowNumber}: VAT Pricing Mode must be Inclusive or Exclusive.`);
  const discountValue = numberValue(text(row.discountValue || '0'), 'Discount Value', rowNumber);
  if (discountType === 'percentage' && discountValue > 100)
    throw new Error(`Row ${rowNumber}: percentage discount cannot exceed 100.`);
  const taxRate = numberValue(text(row.taxRate || '0'), 'Tax Rate', rowNumber);
  if (taxRate > 100) throw new Error(`Row ${rowNumber}: Tax Rate cannot exceed 100.`);
  const packPricingEnabled = booleanValue(
    text(row.packPricingEnabled),
    'Pack / Carton Pricing Enabled',
    rowNumber
  );
  const packPrice = packPricingEnabled
    ? numberValue(text(row.packPrice), 'Pack / Carton Price', rowNumber, 0.01)
    : 0;
  const packQuantity = packPricingEnabled
    ? numberValue(text(row.packQuantity), 'Pieces per Pack / Carton', rowNumber, 1)
    : 0;
  if (packPricingEnabled && !Number.isInteger(packQuantity))
    throw new Error(`Row ${rowNumber}: Pieces per Pack / Carton must be a whole number.`);
  const skuKey = `sku:${sku.toLowerCase()}`;
  const barcodeKey = `barcode:${barcode.toLowerCase()}`;
  if (existingIds.has(skuKey) || existingIds.has(barcodeKey))
    throw new Error(
      `Row ${rowNumber}: SKU or barcode already appears in this upload or inventory.`
    );
  existingIds.add(skuKey);
  existingIds.add(barcodeKey);
  const id = `inv-${typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${rowNumber}-${Math.random().toString(36).slice(2)}`}`;
  const stockStatus: StockStatus = computeStockStatus(currentQty, reorderLevel, expiryDate);
  return {
    id,
    name,
    genericName,
    sku,
    barcode,
    category: text(row.category) || 'General',
    batchLot: text(row.batchLot) || 'N/A',
    currentQty,
    reorderLevel,
    maxStock: numberValue(
      text(row.maxStock || String(Math.max(currentQty, reorderLevel))),
      'Max Stock Capacity',
      rowNumber,
      1
    ),
    unitCost,
    sellingPrice,
    profitMargin: computeProfitMargin(unitCost, sellingPrice),
    expiryDate,
    manufactureDate,
    supplier: text(row.supplier) || 'Unassigned',
    supplierPhone: text(row.supplierPhone) || undefined,
    supplierInvoiceNumber: text(row.supplierInvoiceNumber) || undefined,
    unitOfMeasurement: text(row.unitOfMeasurement) || 'unit',
    productStatus: productStatus as 'active' | 'inactive',
    requiresApproval: booleanValue(text(row.requiresApproval), 'Requires Approval', rowNumber),
    isControlled: booleanValue(text(row.isControlled), 'Controlled Product', rowNumber),
    discountType: discountType as 'none' | 'percentage' | 'fixed',
    discountValue,
    taxApplicable:
      booleanValue(text(row.taxApplicable), 'Tax Applicable', rowNumber, taxRate > 0) ||
      taxRate > 0,
    taxId: text(row.taxId) || undefined,
    taxRate,
    taxMode: taxMode as 'inclusive' | 'exclusive',
    packPricingEnabled,
    packPrice: packPricingEnabled ? packPrice : undefined,
    packQuantity: packPricingEnabled ? packQuantity : undefined,
    packUnit,
    location: text(row.location),
    lastRestocked: dateValue(
      text(row.lastRestocked),
      'Last Restocked',
      rowNumber,
      new Date().toISOString().slice(0, 10)
    ),
    stockStatus,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

const xmlEscape = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function zipStore(files: Array<[string, string]>): Blob {
  const encoder = new TextEncoder();
  const blobPart = (bytes: Uint8Array): ArrayBuffer =>
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const u16 = (value: number) => [value & 255, (value >>> 8) & 255];
  const u32 = (value: number) => [
    value & 255,
    (value >>> 8) & 255,
    (value >>> 16) & 255,
    (value >>> 24) & 255,
  ];
  for (const [name, content] of files) {
    const nameBytes = encoder.encode(name);
    const data = encoder.encode(content);
    const crc = crc32(data);
    const local = new Uint8Array([
      ...new Uint8Array(new Uint32Array([0x04034b50]).buffer),
      ...u16(20),
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      ...u32(crc),
      ...u32(data.length),
      ...u32(data.length),
      ...u16(nameBytes.length),
      0,
      0,
      ...nameBytes,
      ...data,
    ]);
    chunks.push(local);
    central.push(
      new Uint8Array([
        ...new Uint8Array(new Uint32Array([0x02014b50]).buffer),
        ...u16(20),
        ...u16(20),
        ...new Array(8).fill(0),
        ...u32(crc),
        ...u32(data.length),
        ...u32(data.length),
        ...u16(nameBytes.length),
        ...new Array(12).fill(0),
        ...u32(offset),
        ...nameBytes,
      ])
    );
    offset += local.length;
  }
  const centralOffset = offset;
  const centralSize = central.reduce((sum, item) => sum + item.length, 0);
  const end = new Uint8Array([
    ...new Uint8Array(new Uint32Array([0x06054b50]).buffer),
    0,
    0,
    0,
    0,
    ...u16(files.length),
    ...u16(files.length),
    ...u32(centralSize),
    ...u32(centralOffset),
    0,
    0,
  ]);
  return new Blob([...chunks, ...central, end].map(blobPart), {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

function bytesToBlobPart(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function worksheet(rows: Array<Array<string | number>>, widths: number[]): string {
  const columnName = (value: number) => {
    let result = '';
    let current = value + 1;
    while (current > 0) {
      const remainder = (current - 1) % 26;
      result = String.fromCharCode(65 + remainder) + result;
      current = Math.floor((current - 1) / 26);
    }
    return result;
  };
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols>${widths.map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`).join('')}</cols><sheetData>${rows
    .map(
      (row, rowIndex) =>
        `<row r="${rowIndex + 1}">${row
          .map((value, columnIndex) => {
            const ref = `${columnName(columnIndex)}${rowIndex + 1}`;
            const content =
              typeof value === 'number'
                ? `<c r="${ref}" s="${rowIndex === 0 ? 1 : 0}" t="n"><v>${value}</v></c>`
                : `<c r="${ref}" s="${rowIndex === 0 ? 1 : 0}" t="inlineStr"><is><t>${xmlEscape(String(value))}</t></is></c>`;
            return content;
          })
          .join('')}</row>`
    )
    .join('')}</sheetData></worksheet>`;
}

export function createBulkProductTemplate(): Blob {
  const headers = BULK_PRODUCT_COLUMNS.map((column) => column.label);
  const example = [
    'Sample Product',
    'Sample Brand / 500g',
    'SAMPLE-001',
    '893000000001',
    'General',
    'BATCH-001',
    25,
    5,
    100,
    1000,
    1500,
    '2027-12-31',
    '2026-01-01',
    'Sample Supplier',
    '',
    '',
    'unit',
    'active',
    'No',
    'No',
    'none',
    0,
    'No',
    '',
    0,
    'exclusive',
    'No',
    '',
    '',
    'pack',
    'Main Store',
    new Date().toISOString().slice(0, 10),
  ];
  const instructions = [
    ['TOVAPOS Bulk Product Upload', ''],
    [
      'How to use',
      'Complete the Product Upload sheet, keep the header names unchanged, save as .xlsx, then upload it in TOVAPOS.',
    ],
    [
      'Required columns',
      'Product Name, Brand / Description, SKU / Barcode / QR Code, Current Qty, Reorder Level, Unit Cost, Selling Price. Required columns are marked with *.',
    ],
    ['Dates', 'Use YYYY-MM-DD, for example 2027-12-31.'],
    [
      'Booleans',
      'Use Yes or No for Requires Approval, Controlled Product, Tax Applicable, and Pack / Carton Pricing Enabled.',
    ],
    ['Duplicates', 'SKU and Barcode must be unique in the upload and in your existing inventory.'],
    [
      'Safety',
      'Rows are validated before import. Invalid rows are not added; fix the reported row errors and upload again.',
    ],
  ];
  const lists = [
    ['Allowed values', 'Values'],
    ['Product Status', 'active, inactive'],
    ['Discount Type', 'none, percentage, fixed'],
    ['VAT Pricing Mode', 'exclusive, inclusive'],
    ['Pack / Carton Unit', 'pack, carton'],
    ['Boolean fields', 'Yes, No'],
  ];
  return zipStore([
    [
      '[Content_Types].xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet3.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>',
    ],
    [
      '_rels/.rels',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    ],
    [
      'xl/workbook.xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Product Upload" sheetId="1" r:id="rId1"/><sheet name="Instructions" sheetId="2" r:id="rId2"/><sheet name="Lists" sheetId="3" r:id="rId3"/></sheets></workbook>',
    ],
    [
      'xl/_rels/workbook.xml.rels',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/><Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
    ],
    [
      'xl/styles.xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Aptos"/></font><font><b/><sz val="11"/><name val="Aptos"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="DCEFEA"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" applyFont="1" applyFill="1"/></cellXfs></styleSheet>',
    ],
    [
      'xl/worksheets/sheet1.xml',
      worksheet(
        [headers, example],
        BULK_PRODUCT_COLUMNS.map(() => 18)
      ),
    ],
    ['xl/worksheets/sheet2.xml', worksheet(instructions, [28, 100])],
    ['xl/worksheets/sheet3.xml', worksheet(lists, [30, 30])],
  ]);
}

export async function readBulkWorkbook(file: File): Promise<BulkProductRow[]> {
  const buffer = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(buffer.buffer);
  const decoder = new TextDecoder();
  const entries = new Map<string, { method: number; data: Uint8Array }>();
  let cursor = buffer.length - 22;
  while (cursor >= 0 && view.getUint32(cursor, true) !== 0x06054b50) cursor -= 1;
  if (cursor < 0) throw new Error('This file is not a valid .xlsx workbook.');
  const centralOffset = view.getUint32(cursor + 16, true);
  const count = view.getUint16(cursor + 10, true);
  let position = centralOffset;
  for (let index = 0; index < count; index += 1) {
    const nameLength = view.getUint16(position + 28, true);
    const extraLength = view.getUint16(position + 30, true);
    const commentLength = view.getUint16(position + 32, true);
    const method = view.getUint16(position + 10, true);
    const size = view.getUint32(position + 20, true);
    const localOffset = view.getUint32(position + 42, true);
    const name = decoder.decode(buffer.slice(position + 46, position + 46 + nameLength));
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const start = localOffset + 30 + localNameLength + localExtraLength;
    entries.set(name, { method, data: buffer.slice(start, start + size) });
    position += 46 + nameLength + extraLength + commentLength;
  }
  const sheet = entries.get('xl/worksheets/sheet1.xml');
  if (!sheet) throw new Error('The workbook is missing the Product Upload sheet.');
  const xml = decoder.decode(
    sheet.method === 8
      ? new Uint8Array(
          await new Response(
            new Blob([bytesToBlobPart(sheet.data)])
              .stream()
              .pipeThrough(new DecompressionStream('deflate-raw'))
          ).arrayBuffer()
        )
      : sheet.data
  );
  const sharedStringsEntry = entries.get('xl/sharedStrings.xml');
  const sharedStringsXml = sharedStringsEntry
    ? decoder.decode(
        sharedStringsEntry.method === 8
          ? new Uint8Array(
              await new Response(
                new Blob([bytesToBlobPart(sharedStringsEntry.data)])
                  .stream()
                  .pipeThrough(new DecompressionStream('deflate-raw'))
              ).arrayBuffer()
            )
          : sharedStringsEntry.data
      )
    : '';
  const sharedStringsDocument = sharedStringsXml
    ? new DOMParser().parseFromString(sharedStringsXml, 'application/xml')
    : null;
  const sharedStrings = sharedStringsDocument
    ? Array.from(sharedStringsDocument.getElementsByTagName('si')).map((item) =>
        Array.from(item.getElementsByTagName('t'))
          .map((textNode) => textNode.textContent ?? '')
          .join('')
      )
    : [];
  const document = new DOMParser().parseFromString(xml, 'application/xml');
  const rows = Array.from(document.getElementsByTagName('row'));
  const values = rows.map((row) =>
    Array.from(row.getElementsByTagName('c')).map((cellNode) => {
      const raw = cellNode.getElementsByTagName('v')[0]?.textContent ?? '';
      return cellNode.getAttribute('t') === 's'
        ? (sharedStrings[Number(raw)] ?? '')
        : (cellNode.getElementsByTagName('t')[0]?.textContent ?? raw);
    })
  );
  const headers = values[0] ?? [];
  const headerErrors = validateBulkHeaders(headers);
  if (headerErrors.length) throw new Error(headerErrors[0]);
  const columnIndexes = new Map(
    BULK_PRODUCT_COLUMNS.map((column) => [
      column.label.toLowerCase(),
      headers.findIndex((header) => header.trim().toLowerCase() === column.label.toLowerCase()),
    ])
  );
  return values
    .slice(1)
    .map((valuesRow, index) => {
      const row: BulkProductRow = { rowNumber: index + 2 };
      for (const column of BULK_PRODUCT_COLUMNS)
        row[column.key] = valuesRow[columnIndexes.get(column.label.toLowerCase()) ?? -1] ?? '';
      return row;
    })
    .filter((row) => Object.values(row).some((value) => value !== '' && value !== row.rowNumber));
}
