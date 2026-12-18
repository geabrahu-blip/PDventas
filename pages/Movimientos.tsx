import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  Loader2,
  RefreshCw,
  Search,
} from 'lucide-react';
import { QueryDocumentSnapshot, DocumentData } from 'firebase/firestore';
import { KardexLog } from '../types';
import { getKardexLogs } from '../services/db';
import { useAuth } from '../context/AuthContext';
import { useInventory } from '../context/InventoryContext';
import { useToast } from '../context/ToastContext';
import { getLocalDateString } from '../utils/dateUtils';
import {
  buildInventoryLookup,
  classifyMovement,
  dateStringToEndTimestamp,
  dateStringToStartTimestamp,
  filterMovements,
  formatMovementQuantity,
  formatMovementVariation,
  formatStockTransition,
  getDefaultSevenDayRange,
  getMovementCategoryLabel,
  getMovementDirection,
  isMovementQuantityUnavailable,
  isNonPosMovement,
  resolveMovementProductName,
  resolveMovementVariation,
} from '../utils/movements';

const PAGE_SIZE = 200;
const MAX_BATCHES_PER_LOAD = 4;
const TARGET_VISIBLE_PER_LOAD = 25;

const formatLogDateTime = (log: Pick<KardexLog, 'timestamp' | 'date'>): string => {
  const dateObj = log.timestamp ? new Date(log.timestamp) : new Date(log.date);
  if (Number.isNaN(dateObj.getTime())) {
    return log.date || '—';
  }
  const datePart = dateObj.toLocaleDateString('es-BO', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
  const timePart = dateObj.toLocaleTimeString('es-BO', {
    hour: '2-digit',
    minute: '2-digit',
  });
  return `${datePart} ${timePart}`;
};

const Movimientos: React.FC = () => {
  const { isAdmin } = useAuth();
  const { inventory } = useInventory();
  const { showToast } = useToast();

  const initialRange = useMemo(() => getDefaultSevenDayRange(), []);
  const [startDate, setStartDate] = useState<string>(initialRange.startDate);
  const [endDate, setEndDate] = useState<string>(initialRange.endDate);
  const [direction, setDirection] = useState<'ALL' | 'ENTRADA' | 'SALIDA'>('ALL');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [includeSaleCancels, setIncludeSaleCancels] = useState<boolean>(false);

  const [rawLogs, setRawLogs] = useState<KardexLog[]>([]);
  const [totalScanned, setTotalScanned] = useState<number>(0);
  const [hasMore, setHasMore] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);

  const lastDocRef = useRef<QueryDocumentSnapshot<DocumentData> | null>(null);
  const includeSaleCancelsRef = useRef<boolean>(includeSaleCancels);
  includeSaleCancelsRef.current = includeSaleCancels;

  const inventoryLookup = useMemo(() => buildInventoryLookup(inventory), [inventory]);

  const fetchMovements = useCallback(
    async (isInitial: boolean, rangeStart: string, rangeEnd: string) => {
      if (isInitial) {
        setIsLoading(true);
        lastDocRef.current = null;
      } else {
        setIsLoadingMore(true);
      }

      try {
        const startTs = dateStringToStartTimestamp(rangeStart);
        const endTs = dateStringToEndTimestamp(rangeEnd);

        let cursor = isInitial ? null : lastDocRef.current;
        const collected: KardexLog[] = [];
        let scannedInCall = 0;
        let visibleFound = 0;
        let reachedEnd = false;

        for (let batch = 0; batch < MAX_BATCHES_PER_LOAD; batch++) {
          const response = await getKardexLogs(cursor, PAGE_SIZE, startTs, endTs);
          const batchItems = response.items || [];
          scannedInCall += batchItems.length;
          collected.push(...batchItems);

          for (const item of batchItems) {
            if (isNonPosMovement(item, includeSaleCancelsRef.current)) {
              visibleFound += 1;
            }
          }

          cursor = response.lastDoc;
          if (batchItems.length < PAGE_SIZE || !cursor) {
            reachedEnd = true;
            break;
          }
          if (visibleFound >= TARGET_VISIBLE_PER_LOAD) {
            break;
          }
        }

        lastDocRef.current = cursor;
        setHasMore(!reachedEnd);
        setTotalScanned((prev) => (isInitial ? scannedInCall : prev + scannedInCall));
        setRawLogs((prev) => {
          const base = isInitial ? [] : prev;
          const seen = new Set(base.map((l) => l.id));
          const deduped = collected.filter((l) => {
            if (seen.has(l.id)) return false;
            seen.add(l.id);
            return true;
          });
          return [...base, ...deduped];
        });
      } catch (error) {
        console.error('Error fetching movements:', error);
        showToast('Error al cargar los movimientos de stock', 'error');
      } finally {
        setIsLoading(false);
        setIsLoadingMore(false);
      }
    },
    [showToast]
  );

  useEffect(() => {
    if (isAdmin) {
      fetchMovements(true, startDate, endDate);
    }
  }, [isAdmin, startDate, endDate, fetchMovements]);

  const visibleLogs = useMemo(() => {
    return filterMovements(
      rawLogs,
      { includeSaleCancels, direction, searchTerm },
      inventoryLookup
    );
  }, [rawLogs, includeSaleCancels, direction, searchTerm, inventoryLookup]);

  if (!isAdmin) {
    return <div className="p-4 text-center text-red-500">Acceso denegado</div>;
  }

  const applyPreset = (preset: 'today' | '7d' | '30d' | 'all') => {
    const now = new Date();
    const todayStr = getLocalDateString(now);
    if (preset === 'today') {
      setStartDate(todayStr);
      setEndDate(todayStr);
    } else if (preset === '7d') {
      const range = getDefaultSevenDayRange(now);
      setStartDate(range.startDate);
      setEndDate(range.endDate);
    } else if (preset === '30d') {
      const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29);
      setStartDate(getLocalDateString(start));
      setEndDate(todayStr);
    } else {
      setStartDate('');
      setEndDate('');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
          <Activity className="w-6 h-6 text-teal-600" />
          Movimientos de Stock
        </h1>
        <button
          type="button"
          onClick={() => fetchMovements(true, startDate, endDate)}
          disabled={isLoading || isLoadingMore}
          className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-teal-700 bg-teal-50 border border-teal-200 rounded-lg hover:bg-teal-100 disabled:opacity-50 self-start"
        >
          <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
          Actualizar
        </button>
      </div>

      {/* Filters */}
      <section className="bg-white rounded-xl shadow-sm border border-gray-200 p-4 space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => applyPreset('today')}
            className="px-3 py-1.5 text-xs font-medium rounded-md border border-gray-200 text-gray-700 hover:bg-gray-50"
          >
            Hoy
          </button>
          <button
            type="button"
            onClick={() => applyPreset('7d')}
            className="px-3 py-1.5 text-xs font-medium rounded-md border border-gray-200 text-gray-700 hover:bg-gray-50"
          >
            Últimos 7 días
          </button>
          <button
            type="button"
            onClick={() => applyPreset('30d')}
            className="px-3 py-1.5 text-xs font-medium rounded-md border border-gray-200 text-gray-700 hover:bg-gray-50"
          >
            Últimos 30 días
          </button>
          <button
            type="button"
            onClick={() => applyPreset('all')}
            className="px-3 py-1.5 text-xs font-medium rounded-md border border-gray-200 text-gray-700 hover:bg-gray-50"
          >
            Todo
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label htmlFor="mov-start-date" className="block text-xs font-medium text-gray-600 mb-1">
              Desde
            </label>
            <input
              id="mov-start-date"
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>
          <div>
            <label htmlFor="mov-end-date" className="block text-xs font-medium text-gray-600 mb-1">
              Hasta
            </label>
            <input
              id="mov-end-date"
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>
          <div>
            <label htmlFor="mov-direction" className="block text-xs font-medium text-gray-600 mb-1">
              Tipo
            </label>
            <select
              id="mov-direction"
              value={direction}
              onChange={(e) => setDirection(e.target.value as 'ALL' | 'ENTRADA' | 'SALIDA')}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-teal-500"
            >
              <option value="ALL">Todos</option>
              <option value="ENTRADA">Entradas</option>
              <option value="SALIDA">Salidas</option>
            </select>
          </div>
          <div>
            <label htmlFor="mov-search" className="block text-xs font-medium text-gray-600 mb-1">
              Buscar producto
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                id="mov-search"
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Nombre, marca o motivo..."
                className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1">
          <label className="inline-flex items-center gap-2 text-sm text-gray-700 cursor-pointer">
            <input
              type="checkbox"
              checked={includeSaleCancels}
              onChange={(e) => setIncludeSaleCancels(e.target.checked)}
              className="rounded border-gray-300 text-teal-600 focus:ring-teal-500"
            />
            Incluir anulaciones de ventas
          </label>
          <span className="text-xs text-gray-500">
            Mostrando {visibleLogs.length} movimiento(s) · {totalScanned} registro(s) revisados (ventas POS excluidas)
          </span>
        </div>
      </section>

      {/* Results */}
      {isLoading ? (
        <div className="flex justify-center items-center py-16">
          <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-teal-600" />
        </div>
      ) : (
        <>
          {/* Desktop Table */}
          <div className="hidden md:block bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-gray-50 text-gray-600 font-medium border-b border-gray-200">
                  <tr>
                    <th className="px-4 py-3">Fecha y hora</th>
                    <th className="px-4 py-3">Producto</th>
                    <th className="px-4 py-3">Presentación</th>
                    <th className="px-4 py-3 text-center">Stock afectado</th>
                    <th className="px-4 py-3 text-center">Cantidad</th>
                    <th className="px-4 py-3">Motivo</th>
                    <th className="px-4 py-3">Usuario</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200">
                  {visibleLogs.map((log) => {
                    const dir = getMovementDirection(log);
                    const isEntry = dir === 'ENTRADA';
                    const category = classifyMovement(log);
                    const variation = resolveMovementVariation(log);
                    const unavailable = isMovementQuantityUnavailable(log);

                    return (
                      <tr key={log.id} className="hover:bg-gray-50">
                        <td className="px-4 py-3 whitespace-nowrap text-gray-600 text-xs">
                          {formatLogDateTime(log)}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-gray-900">
                            {resolveMovementProductName(log, inventoryLookup)}
                          </div>
                          <span className="inline-block text-[11px] px-1.5 py-0.5 rounded bg-gray-100 text-gray-600 mt-0.5">
                            {getMovementCategoryLabel(category)}
                          </span>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap text-gray-700">
                          {formatMovementVariation(variation)}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap text-center text-gray-600 font-mono text-xs">
                          {formatStockTransition(log)}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap text-center">
                          {unavailable ? (
                            <span className="text-xs italic text-gray-400">No disponible</span>
                          ) : (
                            <span
                              className={`inline-flex items-center gap-0.5 font-bold ${
                                isEntry ? 'text-green-600' : 'text-red-600'
                              }`}
                            >
                              {isEntry ? (
                                <ArrowUpRight className="w-3.5 h-3.5" />
                              ) : (
                                <ArrowDownRight className="w-3.5 h-3.5" />
                              )}
                              {formatMovementQuantity(log)}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-gray-600 max-w-xs break-words">
                          {log.reason || '—'}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap text-gray-600">
                          {log.userName || '—'}
                        </td>
                      </tr>
                    );
                  })}
                  {visibleLogs.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-4 py-10 text-center text-gray-500">
                        No se encontraron movimientos con los filtros actuales.
                        {hasMore && ' Puedes pulsar "Cargar más" para revisar registros anteriores.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile Cards */}
          <div className="md:hidden space-y-3">
            {visibleLogs.map((log) => {
              const dir = getMovementDirection(log);
              const isEntry = dir === 'ENTRADA';
              const category = classifyMovement(log);
              const variation = resolveMovementVariation(log);
              const unavailable = isMovementQuantityUnavailable(log);

              return (
                <article
                  key={log.id}
                  className="bg-white rounded-xl shadow-sm border border-gray-200 p-4 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold text-gray-900 text-sm truncate">
                        {resolveMovementProductName(log, inventoryLookup)}
                      </p>
                      <p className="text-xs text-gray-500">{formatLogDateTime(log)}</p>
                    </div>
                    {unavailable ? (
                      <span className="text-xs italic text-gray-400 shrink-0">No disponible</span>
                    ) : (
                      <span
                        className={`inline-flex items-center gap-0.5 text-sm font-bold shrink-0 ${
                          isEntry ? 'text-green-600' : 'text-red-600'
                        }`}
                      >
                        {isEntry ? (
                          <ArrowUpRight className="w-4 h-4" />
                        ) : (
                          <ArrowDownRight className="w-4 h-4" />
                        )}
                        {formatMovementQuantity(log)}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="px-2 py-0.5 rounded-full bg-gray-100 text-gray-700 font-medium">
                      {getMovementCategoryLabel(category)}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-teal-50 text-teal-700">
                      {formatMovementVariation(variation)}
                    </span>
                    <span className="text-gray-600 font-mono">
                      Stock: {formatStockTransition(log)}
                    </span>
                  </div>

                  <p className="text-xs text-gray-600 break-words">
                    <span className="font-medium text-gray-700">Motivo:</span> {log.reason || '—'}
                  </p>
                  <p className="text-xs text-gray-500">
                    <span className="font-medium text-gray-700">Usuario:</span> {log.userName || '—'}
                  </p>
                </article>
              );
            })}
            {visibleLogs.length === 0 && (
              <div className="bg-white rounded-xl border border-gray-200 p-8 text-center text-sm text-gray-500">
                No se encontraron movimientos con los filtros actuales.
                {hasMore && ' Puedes pulsar "Cargar más" para revisar registros anteriores.'}
              </div>
            )}
          </div>

          {/* Load More */}
          {hasMore && (
            <div className="flex justify-center pt-2 pb-4">
              <button
                type="button"
                onClick={() => fetchMovements(false, startDate, endDate)}
                disabled={isLoadingMore}
                className="inline-flex items-center gap-2 px-6 py-2.5 bg-white shadow-sm border border-gray-300 rounded-full text-sm font-medium text-teal-700 hover:bg-teal-50 disabled:opacity-50 transition-colors"
              >
                {isLoadingMore && <Loader2 className="w-4 h-4 animate-spin" />}
                {isLoadingMore ? 'Cargando...' : 'Cargar más'}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
};

export default Movimientos;
