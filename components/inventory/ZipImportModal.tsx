import React, { useMemo, useState } from 'react';
import {
  X,
  Upload,
  FileArchive,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Image as ImageIcon,
  RotateCcw,
  Loader2,
} from 'lucide-react';
import type { InventoryItem } from '../../types';
import {
  parseKaoruCatalogZip,
  type ParsedKaoruRow,
  type ParsedKaoruZipResult,
} from '../../utils/zipImport';
import {
  executeKaoruZipImport,
  generateImportBatchId,
  type ImportItemResult,
  type ZipImportBatchResult,
} from '../../services/zipImporter';

interface ZipImportModalProps {
  existingInventory: InventoryItem[];
  callerUid?: string;
  onClose: () => void;
  onImported: (createdItems: InventoryItem[]) => void;
}

interface ZipImportErrorBoundaryProps {
  onClose: () => void;
  children: React.ReactNode;
}

interface ZipImportErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ZipImportErrorBoundary extends React.Component<
  ZipImportErrorBoundaryProps,
  ZipImportErrorBoundaryState
> {
  constructor(props: ZipImportErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: unknown): ZipImportErrorBoundaryState {
    const message =
      error instanceof Error
        ? error.message
        : 'Error inesperado al inicializar el importador ZIP.';
    return { hasError: true, errorMessage: message };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo): void {
    console.error('[ZipImportModal] Error al renderizar el importador ZIP:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-[70] flex items-center justify-center p-4">
          <div
            role="alert"
            className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-4 border border-red-200"
          >
            <div className="flex items-start gap-3">
              <XCircle className="w-6 h-6 text-red-600 shrink-0 mt-0.5" />
              <div>
                <h2 className="text-base font-bold text-gray-900">
                  No se pudo abrir el importador ZIP
                </h2>
                <p className="text-sm text-gray-600 mt-1">
                  Ocurrió un error al inicializar la herramienta de importación. El resto del inventario sigue funcionando con normalidad.
                </p>
                {this.state.errorMessage && (
                  <p className="text-xs font-mono text-red-700 bg-red-50 border border-red-100 rounded-lg p-2 mt-2 break-words">
                    {this.state.errorMessage}
                  </p>
                )}
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={this.props.onClose}
                className="px-4 py-2 text-sm font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-lg transition-colors"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export const ZipImportModal: React.FC<ZipImportModalProps> = ({
  existingInventory = [],
  callerUid,
  onClose,
  onImported,
}) => {
  const [fileName, setFileName] = useState<string>('');
  const [isParsing, setIsParsing] = useState(false);
  const [parsed, setParsed] = useState<ParsedKaoruZipResult | null>(null);
  const [selectedRows, setSelectedRows] = useState<Set<number>>(new Set());

  const [isImporting, setIsImporting] = useState(false);
  const [progress, setProgress] = useState<{ current: number; total: number }>({
    current: 0,
    total: 0,
  });
  const [batchId, setBatchId] = useState<string>('');
  const [batchResult, setBatchResult] = useState<ZipImportBatchResult | null>(null);
  const [fatalImportError, setFatalImportError] = useState<string | null>(null);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setFileName(file.name);
    setParsed(null);
    setBatchResult(null);
    setFatalImportError(null);
    setIsParsing(true);

    try {
      const result = await parseKaoruCatalogZip(file, existingInventory);
      setParsed(result);

      // Auto-select ONLY valid new products; duplicates and similarity warnings require explicit review
      const defaultSelected = new Set<number>();
      for (const row of result.rows) {
        if (row.errors.length === 0 && row.duplicateStatus === 'new') {
          defaultSelected.add(row.rowNumber);
        }
      }
      setSelectedRows(defaultSelected);
      setBatchId(generateImportBatchId());
    } catch (err: any) {
      setParsed({
        rows: [],
        missingColumns: [],
        fatalError: err?.message || 'Error inesperado al leer el archivo ZIP.',
        summary: {
          totalRows: 0,
          validNew: 0,
          duplicateOrigin: 0,
          duplicateInZip: 0,
          duplicateBarcode: 0,
          similarWarning: 0,
          invalidRows: 0,
          imagesFound: 0,
          imagesMissingOrInvalid: 0,
        },
      });
    } finally {
      setIsParsing(false);
    }
  };

  const toggleRowSelection = (row: ParsedKaoruRow) => {
    if (row.errors.length > 0 || row.duplicateStatus === 'duplicate_origin' || row.duplicateStatus === 'duplicate_in_zip') {
      return;
    }
    setSelectedRows((prev) => {
      const next = new Set(prev);
      if (next.has(row.rowNumber)) next.delete(row.rowNumber);
      else next.add(row.rowNumber);
      return next;
    });
  };

  const selectedCount = useMemo(() => selectedRows.size, [selectedRows]);

  const runImport = async (rowsToProcess: ParsedKaoruRow[], selection: Set<number>, reuseBatchId?: string) => {
    setIsImporting(true);
    setFatalImportError(null);
    setProgress({ current: 0, total: rowsToProcess.length });

    try {
      const currentBatchId = reuseBatchId || batchId || generateImportBatchId();
      setBatchId(currentBatchId);

      const res = await executeKaoruZipImport({
        rows: rowsToProcess,
        selectedRowNumbers: selection,
        importBatchId: currentBatchId,
        callerUid,
        onProgress: ({ current, total }) => {
          setProgress({ current, total });
        },
      });

      if (res.createdItems.length > 0) {
        onImported(res.createdItems);
      }

      if (batchResult && reuseBatchId) {
        // Merge retry results with prior results by rowNumber
        const updatedByRow = new Map<number, ImportItemResult>();
        for (const r of batchResult.results) updatedByRow.set(r.rowNumber, r);
        for (const r of res.results) updatedByRow.set(r.rowNumber, r);

        const mergedResults = Array.from(updatedByRow.values()).sort(
          (a, b) => a.rowNumber - b.rowNumber
        );
        const importedCount = mergedResults.filter((r) => r.status === 'imported').length;
        const skippedCount = mergedResults.filter((r) => r.status === 'skipped').length;
        const failedCount = mergedResults.filter((r) => r.status === 'failed').length;

        setBatchResult({
          importBatchId: currentBatchId,
          completedSuccessfully: failedCount === 0,
          importedCount,
          skippedCount,
          failedCount,
          createdItems: [...batchResult.createdItems, ...res.createdItems],
          results: mergedResults,
        });
      } else {
        setBatchResult(res);
      }
    } catch (err: any) {
      setFatalImportError(err?.message || 'Error crítico al ejecutar la importación.');
    } finally {
      setIsImporting(false);
    }
  };

  const handleConfirmImport = async () => {
    if (!parsed || selectedRows.size === 0 || isImporting) return;
    await runImport(parsed.rows, selectedRows, batchId);
  };

  const handleRetryFailed = async () => {
    if (!parsed || !batchResult || isImporting) return;
    const failedRowNumbers = new Set(
      batchResult.results.filter((r) => r.status === 'failed').map((r) => r.rowNumber)
    );
    const failedRows = parsed.rows.filter((r) => failedRowNumbers.has(r.rowNumber));
    if (failedRows.length === 0) return;
    await runImport(failedRows, failedRowNumbers, batchResult.importBatchId);
  };

  const getStatusBadge = (row: ParsedKaoruRow) => {
    if (row.errors.length > 0) {
      return (
        <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-red-100 text-red-700">
          Error
        </span>
      );
    }
    if (row.duplicateStatus === 'duplicate_origin' || row.duplicateStatus === 'duplicate_in_zip') {
      return (
        <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-gray-200 text-gray-700">
          Duplicado (omitido)
        </span>
      );
    }
    if (row.duplicateStatus === 'duplicate_barcode') {
      return (
        <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-orange-100 text-orange-800">
          Código repetido
        </span>
      );
    }
    if (row.duplicateStatus === 'similar_warning') {
      return (
        <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100 text-amber-800">
          Posible similar
        </span>
      );
    }
    return (
      <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-100 text-emerald-800">
        Nuevo
      </span>
    );
  };

  return (
    <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-[70] flex items-center justify-center p-2 sm:p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-gray-200 bg-slate-50 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-teal-100 text-teal-700">
              <FileArchive className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold text-gray-900">
                Importar Perfumes desde ZIP (Kaoru Parfums)
              </h2>
              <p className="text-xs text-gray-500">
                Stock inicial 0 (pendiente de conteo) · Imágenes en Storage propio de Piel Divina
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isImporting}
            onClick={onClose}
            className="p-2 text-gray-400 hover:text-gray-600 hover:bg-gray-200 rounded-full transition-colors disabled:opacity-40"
            aria-label="Cerrar importador ZIP"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {/* Step 1: File Picker */}
          {!batchResult && (
            <div className="border-2 border-dashed border-gray-300 rounded-xl p-5 bg-gray-50/70 flex flex-col sm:flex-row items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <Upload className="w-6 h-6 text-teal-600 shrink-0" />
                <div>
                  <p className="text-sm font-semibold text-gray-800">
                    {fileName ? `Archivo seleccionado: ${fileName}` : 'Selecciona el archivo ZIP generado por Kaoru'}
                  </p>
                  <p className="text-xs text-gray-500">
                    Acepta formato JSON (<code className="font-mono">products.json</code> +{' '}
                    <code className="font-mono">manifest.json</code> +{' '}
                    <code className="font-mono">images/</code>) o Excel (
                    <code className="font-mono">.xlsx</code> hoja{' '}
                    <code className="font-mono">Catalogo_Perfumes</code> +{' '}
                    <code className="font-mono">imagenes/</code>).
                  </p>
                </div>
              </div>
              <label className="px-4 py-2 bg-teal-600 hover:bg-teal-700 text-white text-sm font-semibold rounded-lg cursor-pointer transition-colors shrink-0">
                {isParsing ? 'Leyendo ZIP...' : fileName ? 'Cambiar ZIP' : 'Seleccionar ZIP'}
                <input
                  type="file"
                  accept=".zip,application/zip"
                  disabled={isParsing || isImporting}
                  onChange={handleFileChange}
                  className="hidden"
                />
              </label>
            </div>
          )}

          {isParsing && (
            <div className="flex items-center justify-center py-10 gap-3 text-teal-700">
              <Loader2 className="w-6 h-6 animate-spin" />
              <span className="text-sm font-medium">Validando Excel, rutas y fotografías del ZIP...</span>
            </div>
          )}

          {parsed?.fatalError && (
            <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 flex items-start gap-2.5">
              <XCircle className="w-5 h-5 shrink-0 mt-0.5" />
              <div className="flex-1 space-y-2">
                <div>
                  <p className="font-bold">No se pudo procesar el archivo ZIP</p>
                  <p className="mt-0.5">{parsed.fatalError}</p>
                </div>
                {parsed.diagnostics && (
                  <div className="rounded-lg border border-red-200/80 bg-white/80 p-3 text-xs text-gray-700 space-y-1.5">
                    <p>
                      <span className="font-semibold text-gray-900">Motivo:</span>{' '}
                      {parsed.diagnostics.reason}
                    </p>
                    <p>
                      <span className="font-semibold text-gray-900">Esperado:</span>{' '}
                      <code className="font-mono bg-gray-100 px-1 rounded">products.json</code> (+{' '}
                      <code className="font-mono bg-gray-100 px-1 rounded">images/</code>) o archivo{' '}
                      <code className="font-mono bg-gray-100 px-1 rounded">.xlsx</code> (hoja{' '}
                      <code className="font-mono bg-gray-100 px-1 rounded">
                        {parsed.diagnostics.expectedSheetName}
                      </code>
                      ).
                    </p>
                    <p>
                      <span className="font-semibold text-gray-900">Archivos XLSX detectados:</span>{' '}
                      {parsed.diagnostics.xlsxFilesDetected.length > 0 ? (
                        <span className="font-mono">
                          {parsed.diagnostics.xlsxFilesDetected.join(', ')}
                        </span>
                      ) : (
                        'Ninguno'
                      )}
                    </p>
                    {Object.keys(parsed.diagnostics.sheetsByFile).length > 0 && (
                      <div>
                        <span className="font-semibold text-gray-900">Hojas disponibles:</span>
                        <ul className="list-disc list-inside mt-0.5 font-mono text-[11px] text-gray-600">
                          {Object.entries(parsed.diagnostics.sheetsByFile).map(([file, sheets]) => (
                            <li key={file}>
                              {file}: {sheets.length > 0 ? sheets.join(', ') : '(sin hojas legibles)'}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    <div>
                      <span className="font-semibold text-gray-900">
                        Archivos encontrados en el ZIP ({parsed.diagnostics.filesFound.length}):
                      </span>{' '}
                      {parsed.diagnostics.filesFound.length > 0 ? (
                        <span className="font-mono text-[11px] text-gray-600 break-all">
                          {parsed.diagnostics.filesFound.slice(0, 15).join(', ')}
                          {parsed.diagnostics.filesFound.length > 15
                            ? ` … (+${parsed.diagnostics.filesFound.length - 15} más)`
                            : ''}
                        </span>
                      ) : (
                        'Ninguno'
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {fatalImportError && (
            <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
              {fatalImportError}
            </div>
          )}

          {/* Step 2: Preview & Validation Summary */}
          {parsed && !parsed.fatalError && !batchResult && (
            <>
              {parsed.packageFormat === 'json' && (
                <div className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900 flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="font-semibold">
                    Formato JSON detectado ({parsed.detectedSourcePath || 'products.json'})
                  </span>
                  {parsed.manifestInfo?.format && (
                    <span className="text-sky-700">
                      Manifest: <code className="font-mono">{parsed.manifestInfo.format}</code>
                      {parsed.manifestInfo.formatVersion
                        ? ` v${parsed.manifestInfo.formatVersion}`
                        : ''}
                    </span>
                  )}
                </div>
              )}
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 text-center">
                <div className="rounded-xl border border-gray-200 bg-white p-2.5">
                  <p className="text-[11px] text-gray-500 font-medium">Total</p>
                  <p className="text-lg font-extrabold text-gray-900">{parsed.summary.totalRows}</p>
                </div>
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-2.5">
                  <p className="text-[11px] text-emerald-700 font-medium">Nuevos</p>
                  <p className="text-lg font-extrabold text-emerald-800">{parsed.summary.validNew}</p>
                </div>
                <div className="rounded-xl border border-gray-200 bg-gray-50 p-2.5">
                  <p className="text-[11px] text-gray-600 font-medium">Ya importados</p>
                  <p className="text-lg font-extrabold text-gray-700">
                    {parsed.summary.duplicateOrigin + parsed.summary.duplicateInZip}
                  </p>
                </div>
                <div className="rounded-xl border border-orange-200 bg-orange-50/50 p-2.5">
                  <p className="text-[11px] text-orange-700 font-medium">Cód. repetido</p>
                  <p className="text-lg font-extrabold text-orange-800">{parsed.summary.duplicateBarcode}</p>
                </div>
                <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-2.5">
                  <p className="text-[11px] text-amber-700 font-medium">Similares</p>
                  <p className="text-lg font-extrabold text-amber-800">{parsed.summary.similarWarning}</p>
                </div>
                <div className="rounded-xl border border-red-200 bg-red-50/50 p-2.5">
                  <p className="text-[11px] text-red-700 font-medium">Errores</p>
                  <p className="text-lg font-extrabold text-red-800">{parsed.summary.invalidRows}</p>
                </div>
                <div className="rounded-xl border border-teal-200 bg-teal-50/50 p-2.5">
                  <p className="text-[11px] text-teal-700 font-medium">Fotos válidas</p>
                  <p className="text-lg font-extrabold text-teal-800">
                    {parsed.summary.imagesFound}
                    {parsed.summary.imagesMissingOrInvalid > 0 && (
                      <span className="text-xs text-amber-700 ml-1">
                        ({parsed.summary.imagesMissingOrInvalid} obs.)
                      </span>
                    )}
                  </p>
                </div>
              </div>

              {/* Progress Bar */}
              {isImporting && (
                <div className="rounded-xl border border-teal-200 bg-teal-50 p-4 space-y-2">
                  <div className="flex justify-between text-xs font-semibold text-teal-800">
                    <span>Importando productos y subiendo fotografías...</span>
                    <span>
                      {progress.current} / {progress.total}
                    </span>
                  </div>
                  <div className="w-full h-2.5 bg-teal-200 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-teal-600 transition-all duration-200"
                      style={{
                        width: `${progress.total > 0 ? Math.round((progress.current / progress.total) * 100) : 0}%`,
                      }}
                    />
                  </div>
                </div>
              )}

              {/* Preview Table */}
              <div className="border border-gray-200 rounded-xl overflow-hidden">
                <div className="overflow-x-auto max-h-[42vh]">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-gray-50 text-gray-600 font-semibold border-b border-gray-200 sticky top-0 z-10">
                      <tr>
                        <th className="px-3 py-2.5 w-10 text-center">Inc.</th>
                        <th className="px-3 py-2.5">Producto / Marca</th>
                        <th className="px-3 py-2.5">Tipo / Categoría / Cap.</th>
                        <th className="px-3 py-2.5 text-right">Precio</th>
                        <th className="px-3 py-2.5 text-center">Foto</th>
                        <th className="px-3 py-2.5">Estado y Observaciones</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {parsed.rows.map((row) => {
                        const disabled =
                          isImporting ||
                          row.errors.length > 0 ||
                          row.duplicateStatus === 'duplicate_origin' ||
                          row.duplicateStatus === 'duplicate_in_zip';
                        const checked = selectedRows.has(row.rowNumber);

                        return (
                          <tr
                            key={row.rowNumber}
                            className={checked ? 'bg-white hover:bg-gray-50' : 'bg-gray-50/70 opacity-80'}
                          >
                            <td className="px-3 py-2.5 text-center">
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={disabled}
                                onChange={() => toggleRowSelection(row)}
                                className="rounded border-gray-300 text-teal-600 focus:ring-teal-500 disabled:opacity-40"
                                aria-label={`Seleccionar fila ${row.rowNumber}`}
                              />
                            </td>
                            <td className="px-3 py-2.5">
                              <div className="font-semibold text-gray-900">{row.name || '—'}</div>
                              <div className="text-[11px] text-gray-500">
                                {row.brand || 'Sin marca'} · ID: {row.sourceProductId || '—'}
                                {row.barcode ? ` · CB: ${row.barcode}` : ''}
                              </div>
                            </td>
                            <td className="px-3 py-2.5 text-gray-600">
                              <div>{row.perfumeType || '—'} / {row.category || '—'}</div>
                              <div className="text-[11px] text-gray-500">
                                {[row.capacity, row.gender, row.duration].filter(Boolean).join(' · ') || '—'}
                              </div>
                            </td>
                            <td className="px-3 py-2.5 text-right whitespace-nowrap">
                              <div className="font-bold text-gray-900">
                                Bs. {row.sellingPrice.toFixed(2)}
                              </div>
                              {row.originalPrice && (
                                <div className="text-[10px] text-gray-400 line-through">
                                  Bs. {row.originalPrice.toFixed(2)}
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-center">
                              {row.imageData ? (
                                <span
                                  className="inline-flex items-center gap-1 text-emerald-700 font-medium"
                                  title={row.imageData.relativePath}
                                >
                                  <ImageIcon className="w-3.5 h-3.5" /> OK
                                </span>
                              ) : row.imageRelativePath ? (
                                <span className="text-amber-700 font-medium">Obs.</span>
                              ) : (
                                <span className="text-gray-400">—</span>
                              )}
                            </td>
                            <td className="px-3 py-2.5 space-y-1">
                              <div>{getStatusBadge(row)}</div>
                              {row.errors.map((err, i) => (
                                <p key={`e-${i}`} className="text-[11px] text-red-600 font-medium">
                                  {err}
                                </p>
                              ))}
                              {row.warnings.map((w, i) => (
                                <p key={`w-${i}`} className="text-[11px] text-amber-700">
                                  {w}
                                </p>
                              ))}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}

          {/* Step 4: Final Per-Product Summary */}
          {batchResult && (
            <div className="space-y-4">
              <div
                className={`rounded-xl border p-4 flex items-start gap-3 ${
                  batchResult.completedSuccessfully
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                    : 'border-amber-300 bg-amber-50 text-amber-900'
                }`}
              >
                {batchResult.completedSuccessfully ? (
                  <CheckCircle2 className="w-6 h-6 text-emerald-600 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-6 h-6 text-amber-600 shrink-0 mt-0.5" />
                )}
                <div className="flex-1">
                  <h3 className="font-bold text-sm sm:text-base">
                    {batchResult.completedSuccessfully
                      ? 'Importación completada correctamente'
                      : 'Importación incompleta — revisa los productos fallidos'}
                  </h3>
                  <p className="text-xs mt-1">
                    Lote: <code className="font-mono font-semibold">{batchResult.importBatchId}</code> ·{' '}
                    <strong>{batchResult.importedCount}</strong> importados ·{' '}
                    <strong>{batchResult.skippedCount}</strong> omitidos ·{' '}
                    <strong>{batchResult.failedCount}</strong> fallidos.
                  </p>
                </div>
                {batchResult.failedCount > 0 && (
                  <button
                    type="button"
                    disabled={isImporting}
                    onClick={handleRetryFailed}
                    className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 shrink-0 disabled:opacity-50"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Reintentar fallidos ({batchResult.failedCount})
                  </button>
                )}
              </div>

              <div className="border border-gray-200 rounded-xl overflow-hidden">
                <div className="overflow-x-auto max-h-[42vh]">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-gray-50 text-gray-600 font-semibold border-b border-gray-200 sticky top-0">
                      <tr>
                        <th className="px-3 py-2">Fila</th>
                        <th className="px-3 py-2">Producto</th>
                        <th className="px-3 py-2">ID Origen</th>
                        <th className="px-3 py-2">Resultado</th>
                        <th className="px-3 py-2">Detalle</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {batchResult.results.map((r) => (
                        <tr key={`${r.rowNumber}-${r.sourceProductId}`}>
                          <td className="px-3 py-2 text-gray-500">{r.rowNumber}</td>
                          <td className="px-3 py-2 font-medium text-gray-900">{r.name}</td>
                          <td className="px-3 py-2 font-mono text-gray-600">{r.sourceProductId || '—'}</td>
                          <td className="px-3 py-2">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                                r.status === 'imported'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : r.status === 'failed'
                                    ? 'bg-red-100 text-red-700'
                                    : 'bg-gray-200 text-gray-700'
                              }`}
                            >
                              {r.status === 'imported'
                                ? 'Importado'
                                : r.status === 'failed'
                                  ? 'Fallido'
                                  : 'Omitido'}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-gray-600">
                            {r.message}
                            {r.imageWarning && (
                              <span className="block text-amber-700">{r.imageWarning}</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-gray-200 bg-slate-50 flex items-center justify-between gap-3">
          <div className="text-xs text-gray-500">
            {!batchResult && parsed && !parsed.fatalError
              ? `${selectedCount} producto(s) seleccionados para importar con stock 0 (pendiente de conteo).`
              : 'Los productos importados quedan ocultos del catálogo público hasta confirmar su conteo físico.'}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isImporting}
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 hover:bg-gray-100 rounded-lg transition-colors disabled:opacity-40"
            >
              {batchResult ? 'Cerrar' : 'Cancelar'}
            </button>
            {!batchResult && parsed && !parsed.fatalError && (
              <button
                type="button"
                disabled={selectedCount === 0 || isImporting}
                onClick={handleConfirmImport}
                className="px-5 py-2 text-sm font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-lg transition-colors disabled:opacity-50 flex items-center gap-2"
              >
                {isImporting && <Loader2 className="w-4 h-4 animate-spin" />}
                Confirmar importación ({selectedCount})
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
