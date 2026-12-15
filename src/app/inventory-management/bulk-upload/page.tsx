'use client';

import { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Upload,
} from 'lucide-react';
import AppLayout from '@/components/AppLayout';
import PermissionGate from '@/components/PermissionGate';
import { usePosStore } from '@/lib/pos/PosStoreProvider';
import {
  createBulkProductTemplate,
  readBulkWorkbook,
  rowToInventoryItem,
  type BulkProductRow,
} from '@/lib/pos/product-bulk-template';
import { toast } from 'sonner';

export default function BulkInventoryUploadPage() {
  const { inventory, settings, hasPermission, updateSettings, upsertInventoryItem } = usePosStore();
  const [rows, setRows] = useState<
    Array<{ row: BulkProductRow; item?: ReturnType<typeof rowToInventoryItem>; error?: string }>
  >([]);
  const [fileName, setFileName] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState<{ added: number; failed: number } | null>(null);
  const validRows = useMemo(() => rows.filter((entry) => entry.item && !entry.error), [rows]);

  const downloadTemplate = () => {
    const url = URL.createObjectURL(createBulkProductTemplate());
    const link = document.createElement('a');
    link.href = url;
    link.download = 'tovapos-product-upload-template.xlsx';
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleFile = async (file?: File) => {
    if (!file) return;
    setBusy(true);
    setResult(null);
    setFileName(file.name);
    try {
      if (!file.name.toLowerCase().endsWith('.xlsx'))
        throw new Error('Please upload the .xlsx template downloaded from this page.');
      const workbookRows = await readBulkWorkbook(file);
      const existingCodes = new Set(
        inventory
          .flatMap((item) => [
            item.sku ? `sku:${item.sku.toLowerCase()}` : '',
            item.barcode ? `barcode:${item.barcode.toLowerCase()}` : '',
          ])
          .filter(Boolean)
      );
      const checked = workbookRows.map((row) => {
        try {
          return { row, item: rowToInventoryItem(row, existingCodes) };
        } catch (error) {
          return { row, error: error instanceof Error ? error.message : 'This row is invalid.' };
        }
      });
      setRows(checked);
      if (!checked.length) toast.error('The workbook has no product rows.');
      else
        toast.success(
          `${checked.filter((entry) => entry.item).length} row(s) are ready for import.`
        );
    } catch (error) {
      setRows([]);
      toast.error(error instanceof Error ? error.message : 'Unable to read workbook.');
    } finally {
      setBusy(false);
    }
  };

  const importRows = async () => {
    if (!validRows.length || busy) return;
    setBusy(true);
    setProgress(0);
    setResult(null);
    let added = 0;
    let failed = 0;
    const categoryKey = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase();
    const categoryByKey = new Map(
      (settings.productCategories ?? []).map((category) => [categoryKey(category), category])
    );
    const categoriesToAdd = new Map<string, string>();
    const entriesToImport = validRows.map((entry) => {
      const category = entry.item!.category.trim().replace(/\s+/g, ' ');
      const key = categoryKey(category);
      const canonical = categoryByKey.get(key) ?? category;
      if (!categoryByKey.has(key)) {
        categoryByKey.set(key, canonical);
        categoriesToAdd.set(key, canonical);
      }
      return { ...entry, item: { ...entry.item!, category: canonical } };
    });
    const importedEntries = [...rows];
    try {
      if (categoriesToAdd.size > 0) {
        if (!hasPermission('categories') && !hasPermission('settings')) {
          throw new Error(
            'You can only use existing categories. Category permission is required to create new categories during bulk upload.'
          );
        }
        const nextCategories = Array.from(categoryByKey.values()).sort((a, b) =>
          a.localeCompare(b)
        );
        await updateSettings({ ...settings, productCategories: nextCategories });
      }
      for (let index = 0; index < entriesToImport.length; index += 1) {
        const entry = entriesToImport[index];
        try {
          await upsertInventoryItem(entry.item!);
          added += 1;
        } catch (error) {
          failed += 1;
          const failedEntry = importedEntries.find(
            (candidate) => candidate.row.rowNumber === entry.row.rowNumber
          );
          if (failedEntry)
            failedEntry.error =
              error instanceof Error
                ? `Row ${entry.row.rowNumber}: ${error.message}`
                : `Row ${entry.row.rowNumber}: Import failed.`;
        }
        setProgress(Math.round(((index + 1) / entriesToImport.length) * 100));
      }
    } catch (error) {
      setRows(
        importedEntries.map((entry) => ({
          ...entry,
          error: error instanceof Error ? error.message : 'Unable to prepare categories.',
        }))
      );
      setBusy(false);
      toast.error(error instanceof Error ? error.message : 'Unable to prepare categories.');
      return;
    }
    setRows(importedEntries);
    setResult({ added, failed });
    setBusy(false);
    if (failed) toast.error(`${failed} product(s) could not be imported. Review the row errors.`);
    else toast.success(`${added} product(s) added to inventory.`);
  };

  return (
    <AppLayout
      title="Bulk Product Upload"
      subtitle="Validate and add products from a clean Excel workbook"
    >
      <PermissionGate permission="add-product">
        <div className="mx-auto max-w-screen-xl space-y-5 p-4 sm:p-6">
          <section className="ui-filter-bar p-5 sm:p-6">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
              <div>
                <div className="flex items-center gap-2 text-primary">
                  <FileSpreadsheet size={20} />
                  <span className="text-xs font-bold uppercase tracking-[0.16em]">
                    Inventory import
                  </span>
                </div>
                <h2 className="mt-2 text-2xl font-bold">Add products in bulk</h2>
                <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
                  Download the prepared Excel template, fill the Product Upload sheet, and upload it
                  here. Every row is validated before it is added to your existing inventory.
                </p>
              </div>
              <button
                type="button"
                onClick={downloadTemplate}
                className="ui-button ui-button-primary shrink-0"
              >
                <Download size={16} /> Download Excel template
              </button>
            </div>
            <div className="mt-5 grid gap-3 md:grid-cols-3">
              <div className="rounded-lg border border-border bg-background p-3">
                <p className="text-xs font-bold text-foreground">1. Download</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Use the preformatted workbook and example row.
                </p>
              </div>
              <div className="rounded-lg border border-border bg-background p-3">
                <p className="text-xs font-bold text-foreground">2. Complete</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Keep the headers unchanged. Required fields have *. Existing categories are
                  matched automatically; new categories are created once before import.
                </p>
              </div>
              <div className="rounded-lg border border-border bg-background p-3">
                <p className="text-xs font-bold text-foreground">3. Validate & import</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Only valid rows are submitted to the secure inventory command.
                </p>
              </div>
            </div>
          </section>
          <section className="ui-filter-bar p-5 sm:p-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h3 className="font-bold">Upload completed workbook</h3>
                <p className="mt-1 text-sm text-muted-foreground">
                  Accepted format: .xlsx from the TOVAPOS template.
                </p>
              </div>
              <label className="ui-button ui-button-quiet cursor-pointer">
                <Upload size={16} />
                {busy ? 'Reading workbook…' : 'Choose Excel file'}
                <input
                  type="file"
                  accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  className="sr-only"
                  onChange={(event) => void handleFile(event.target.files?.[0])}
                />
              </label>
            </div>
            {fileName && (
              <p className="mt-3 text-xs text-muted-foreground">
                Selected: <span className="font-semibold text-foreground">{fileName}</span>
              </p>
            )}
          </section>
          {rows.length > 0 && (
            <section className="ui-table-wrap">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
                <div>
                  <h3 className="font-bold">Validation preview</h3>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {validRows.length} valid of {rows.length} row(s). Invalid rows will not be
                    added.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={importRows}
                  disabled={!validRows.length || busy}
                  className="ui-button ui-button-primary disabled:opacity-50"
                >
                  {busy ? (
                    <Loader2 size={16} className="animate-spin" />
                  ) : (
                    <CheckCircle2 size={16} />
                  )}{' '}
                  {busy ? `Importing ${progress}%` : `Import ${validRows.length} valid row(s)`}
                </button>
              </div>
              <div className="max-h-[32rem] space-y-2 overflow-y-auto p-3 sm:hidden">
                {rows.map((entry) => (
                  <article key={entry.row.rowNumber} className="rounded-lg border border-border p-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h4 className="break-words text-sm font-semibold">
                          {entry.row.name || 'Unnamed product'}
                        </h4>
                        <p className="mt-1 break-all font-mono text-xs text-muted-foreground">
                          Row {entry.row.rowNumber} · {entry.row.sku || 'No SKU'}
                        </p>
                      </div>
                      {entry.error ? (
                        <span className="shrink-0 text-xs font-semibold text-danger">Invalid</span>
                      ) : (
                        <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-success">
                          <CheckCircle2 size={14} /> Ready
                        </span>
                      )}
                    </div>
                    <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
                      <div className="rounded-md bg-muted/40 p-2">
                        <dt className="text-muted-foreground">Quantity</dt>
                        <dd className="mt-0.5 font-medium tabular-nums">
                          {entry.row.currentQty || '—'}
                        </dd>
                      </div>
                      <div className="rounded-md bg-muted/40 p-2">
                        <dt className="text-muted-foreground">Selling price</dt>
                        <dd className="mt-0.5 font-medium tabular-nums">
                          {entry.row.sellingPrice || '—'}
                        </dd>
                      </div>
                    </dl>
                    {entry.error && (
                      <p className="mt-2 break-words text-xs text-danger">{entry.error}</p>
                    )}
                  </article>
                ))}
              </div>
              <div className="hidden max-h-[32rem] overflow-auto sm:block">
                <table className="w-full min-w-[720px] text-left text-sm">
                  <thead>
                    <tr>
                      <th className="px-4 py-3">Row</th>
                      <th className="px-4 py-3">Product</th>
                      <th className="px-4 py-3">SKU</th>
                      <th className="px-4 py-3">Qty</th>
                      <th className="px-4 py-3">Price</th>
                      <th className="px-4 py-3">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((entry) => (
                      <tr key={entry.row.rowNumber}>
                        <td className="px-4 py-3 font-mono text-xs">{entry.row.rowNumber}</td>
                        <td className="px-4 py-3 font-semibold">{entry.row.name || '—'}</td>
                        <td className="px-4 py-3 font-mono text-xs">{entry.row.sku || '—'}</td>
                        <td className="px-4 py-3 tabular-nums">{entry.row.currentQty || '—'}</td>
                        <td className="px-4 py-3 tabular-nums">{entry.row.sellingPrice || '—'}</td>
                        <td className="px-4 py-3">
                          {entry.error ? (
                            <span className="inline-flex items-start gap-1.5 text-xs font-semibold text-danger">
                              <AlertCircle size={15} className="mt-0.5 shrink-0" />
                              {entry.error}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-success">
                              <CheckCircle2 size={15} />
                              Ready
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
          {result && (
            <section className="rounded-xl border border-success/30 bg-success/10 p-4 text-sm">
              <p className="font-bold text-success">Import finished</p>
              <p className="mt-1 text-muted-foreground">
                {result.added} product(s) added successfully
                {result.failed
                  ? `; ${result.failed} failed and remain visible above for correction.`
                  : '.'}
              </p>
            </section>
          )}
        </div>
      </PermissionGate>
    </AppLayout>
  );
}
