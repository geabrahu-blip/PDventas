import { useState, useEffect, useCallback, useMemo } from 'react';
import { Sale } from '../types';
import { getSales, cancelSale } from '../services/db';
import { Calendar, Trash2, Search, Printer, Trophy, Droplets, Sparkles } from 'lucide-react';
import { useToast } from '../context/ToastContext';
import ConfirmModal from '../components/ConfirmModal';
import { useAuth } from '../context/AuthContext';
import { getLocalDateString, getYesterdayDateString, getThisWeekRange, getThisMonthRange } from '../utils/dateUtils';
import { useInventory } from '../context/InventoryContext';
import { printReceipt } from '../utils/printReceipt';
import { calculateSalesByCategory } from '../utils/salesByCategory';
import { calculateSalesAnalytics } from '../utils/salesAnalytics';
import { resolveSaleDiscountInfo } from '../utils/discounts';

const SalesReport = () => {
  const { showToast } = useToast();
  const { user, isAdmin } = useAuth();
  const hasAdminAccess = Boolean(isAdmin && user?.role === 'admin');
  const { inventory, refreshInventory } = useInventory();
  const [sales, setSales] = useState<Sale[]>([]);

  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [saleToDelete, setSaleToDelete] = useState<Sale | null>(null);

  // Filters
  const [startDate, setStartDate] = useState<string>(() => getLocalDateString());
  const [endDate, setEndDate] = useState<string>(() => getLocalDateString());
  // Active quick filter to style buttons
  const [activeFilter, setActiveFilter] = useState<'hoy' | 'ayer' | 'semana' | 'mes' | 'todas' | 'custom'>('hoy');
  const [selectedAnalyticsCategory, setSelectedAnalyticsCategory] = useState<'Perfumes' | 'Skincare'>('Perfumes');

  const loadData = useCallback(async () => {
    try {
      // Vendors strictly see their own sales from today
      if (!isAdmin) {
        if (!user?.id) {
          setSales([]);
          return;
        }
        const today = getLocalDateString();
        const salesData = await getSales(today, today, user.id);
        const filteredVendorSales = salesData.filter(
          (sale) => sale.status !== 'PENDING_QR' && sale.userId === user.id
        );
        setSales(filteredVendorSales);
        return;
      }

      // Admin sees based on range (excluding incomplete PENDING_QR orders)
      const salesData = activeFilter === 'todas'
        ? await getSales()
        : await getSales(startDate, endDate);
      setSales(salesData.filter((sale) => sale.status !== 'PENDING_QR'));
    } catch (error) {
      console.error('Error loading sales:', error);
      showToast('Error al cargar ventas', 'error');
    }
  }, [showToast, startDate, endDate, isAdmin, activeFilter, user?.id]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const setFilterHoy = () => {
    const today = getLocalDateString();
    setStartDate(today);
    setEndDate(today);
    setActiveFilter('hoy');
  };

  const setFilterAyer = () => {
    const ayer = getYesterdayDateString();
    setStartDate(ayer);
    setEndDate(ayer);
    setActiveFilter('ayer');
  };

  const setFilterSemana = () => {
    const { start, end } = getThisWeekRange();
    setStartDate(start);
    setEndDate(end);
    setActiveFilter('semana');
  };

  const setFilterMes = () => {
    const { start, end } = getThisMonthRange();
    setStartDate(start);
    setEndDate(end);
    setActiveFilter('mes');
  };

  const setFilterTodas = () => {
    setStartDate('');
    setEndDate('');
    setActiveFilter('todas');
  };

  const handleCustomReport = () => {
    setActiveFilter('custom');
    loadData();
  };

  const handleDeleteClick = (sale: Sale) => {
    setSaleToDelete(sale);
    setIsDeleteModalOpen(true);
  };

  const handleReprint = (sale: Sale) => {
    printReceipt({
      items: sale.items.map((item) => ({
        name: item.name,
        quantity: item.quantity,
        price: item.price
      })),
      subtotal: sale.subtotal,
      discount: sale.globalDiscount ?? sale.discount ?? 0,
      total: sale.total,
      date: new Date(sale.date),
      paymentMethod: sale.paymentMethod,
      amountCash: sale.paymentMethod === 'Mixto' ? (sale.amountCash ?? 0) : undefined,
      amountQR: sale.paymentMethod === 'Mixto' ? (sale.amountQR ?? 0) : undefined
    });
  };

  const confirmDelete = async () => {
    if (!saleToDelete) return;

    try {
      showToast('Anulando venta...', 'info');
      await cancelSale(saleToDelete.id, saleToDelete.items);

      // Actualizar inventario local para reflejar la devolución del stock en otras vistas
      refreshInventory();

      showToast('Venta anulada correctamente. Stock devuelto.', 'success');
      loadData();
    } catch (error) {
      console.error('Error canceling sale:', error);
      showToast('Hubo un error al anular la venta', 'error');
    } finally {
      setIsDeleteModalOpen(false);
      setSaleToDelete(null);
    }
  };

  const totalSalesAmount = sales.reduce((sum, sale) => sum + sale.total, 0);

  const totalCashSales = sales.reduce((sum, sale) => {
    if (sale.paymentMethod === 'Cash') return sum + sale.total;
    if (sale.paymentMethod === 'Mixto' && sale.amountCash) return sum + sale.amountCash;
    return sum;
  }, 0);

  const totalQRSales = sales.reduce((sum, sale) => {
    if (sale.paymentMethod === 'QR') return sum + sale.total;
    if (sale.paymentMethod === 'Mixto' && sale.amountQR) return sum + sale.amountQR;
    return sum;
  }, 0);

  const categoryReport = useMemo(
    () => calculateSalesByCategory(sales, inventory, !isAdmin ? user?.id : undefined),
    [sales, inventory, isAdmin, user?.id]
  );

  // New commercial analytics are strictly admin-only
  const salesAnalytics = useMemo(
    () => (hasAdminAccess ? calculateSalesAnalytics(sales, inventory) : null),
    [hasAdminAccess, sales, inventory]
  );

  // Used to display the header dynamically
  const displayTitle = useMemo(() => {
    if (!isAdmin) return 'Ventas de Hoy';

    if (activeFilter === 'todas') return 'Todas las Ventas';
    if (startDate === endDate) return `Ventas en ${new Date(startDate + 'T12:00:00').toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' })}`;

    return `Ventas desde ${new Date(startDate + 'T12:00:00').toLocaleDateString('es-ES')} hasta ${new Date(endDate + 'T12:00:00').toLocaleDateString('es-ES')}`;
  }, [isAdmin, activeFilter, startDate, endDate]);


  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-gray-900">
          {displayTitle}
        </h1>
      </div>

      {/* Filters Interface (Only Admin) */}
      {isAdmin ? (
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
          <div className="bg-slate-50 px-6 py-4 border-b border-gray-200 flex items-center gap-2">
            <Calendar className="w-5 h-5 text-indigo-600" />
            <h2 className="font-semibold text-gray-800">Filtrar Ventas por Período</h2>
          </div>

          <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-8 md:gap-4">
            {/* Quick Selection */}
            <div>
              <label className="block text-sm font-medium text-gray-600 mb-3">Selección Rápida</label>
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={setFilterHoy}
                  className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors flex items-center gap-2 shadow-sm ${activeFilter === 'hoy' ? 'bg-blue-600 text-white hover:bg-blue-700' : 'bg-blue-500 text-white hover:bg-blue-600'}`}
                >
                  <Calendar className="w-4 h-4" /> Hoy
                </button>
                <button
                  onClick={setFilterAyer}
                  className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors flex items-center gap-2 shadow-sm ${activeFilter === 'ayer' ? 'bg-orange-600 text-white hover:bg-orange-700' : 'bg-orange-500 text-white hover:bg-orange-600'}`}
                >
                  <Calendar className="w-4 h-4" /> Ayer
                </button>
                <button
                  onClick={setFilterSemana}
                  className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors flex items-center gap-2 shadow-sm ${activeFilter === 'semana' ? 'bg-red-600 text-white hover:bg-red-700' : 'bg-red-500 text-white hover:bg-red-600'}`}
                >
                  <Calendar className="w-4 h-4" /> Semana
                </button>
                <button
                  onClick={setFilterMes}
                  className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors flex items-center gap-2 shadow-sm ${activeFilter === 'mes' ? 'bg-purple-700 text-white hover:bg-purple-800' : 'bg-purple-600 text-white hover:bg-purple-700'}`}
                >
                  <Calendar className="w-4 h-4" /> Mes
                </button>
                <button
                  onClick={setFilterTodas}
                  className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors flex items-center gap-2 shadow-sm ${activeFilter === 'todas' ? 'bg-green-700 text-white hover:bg-green-800' : 'bg-green-600 text-white hover:bg-green-700'}`}
                >
                  <Search className="w-4 h-4" /> Todas
                </button>
              </div>
            </div>

            {/* Custom Period */}
            <div>
              <label className="block text-sm font-medium text-gray-600 mb-3">Período Personalizado</label>
              <div className="bg-gray-50/50 p-4 rounded-xl border border-gray-100 flex flex-col gap-4">
                <div className="flex items-center gap-4">
                  <div className="flex-1">
                    <label className="block text-[11px] font-medium text-gray-500 mb-1">Fecha Inicio *</label>
                    <input
                      type="date"
                      value={startDate}
                      onChange={(e) => {
                        setStartDate(e.target.value);
                        setActiveFilter('custom');
                      }}
                      className="w-full border-gray-200 rounded-lg shadow-sm focus:ring-indigo-500 focus:border-indigo-500 text-sm py-2 px-3"
                    />
                  </div>
                  <div className="flex-1">
                    <label className="block text-[11px] font-medium text-gray-500 mb-1">Fecha Fin *</label>
                    <input
                      type="date"
                      value={endDate}
                      onChange={(e) => {
                        setEndDate(e.target.value);
                        setActiveFilter('custom');
                      }}
                      className="w-full border-gray-200 rounded-lg shadow-sm focus:ring-indigo-500 focus:border-indigo-500 text-sm py-2 px-3"
                    />
                  </div>
                </div>
                <button
                  onClick={handleCustomReport}
                  className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-medium py-2 rounded-lg transition-colors flex items-center justify-center gap-2 shadow-sm"
                >
                  <Search className="w-4 h-4" /> Generar Reporte
                </button>
              </div>
            </div>
          </div>

          <div className="bg-gray-50 px-6 py-3 border-t border-gray-200 flex justify-between items-center text-xs text-gray-500">
            <span>Período seleccionado: {activeFilter !== 'todas' ? `${startDate} - ${endDate}` : 'Todos los registros'}</span>
            <span className="text-indigo-600 font-medium">Reporte en tiempo real</span>
          </div>
        </div>
      ) : (
        <div className="bg-teal-50 p-4 rounded-lg border border-teal-100 flex items-center gap-2">
          <Calendar className="w-5 h-5 text-teal-600" />
          <span className="text-teal-800 font-medium">Estás visualizando tus ventas de hoy.</span>
        </div>
      )}

      {/* Summary Cards */}
      {(() => {
        const totalDiscountsAmount = sales.reduce((sum, s) => {
          const info = resolveSaleDiscountInfo(s);
          return sum + (info.discount && info.discount > 0 ? info.discount : 0);
        }, 0);
        const discountedSalesCount = sales.filter((s) => {
          const info = resolveSaleDiscountInfo(s);
          return info.discount !== null && info.discount > 0;
        }).length;

        return (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-200 flex flex-col items-center justify-center text-center">
          <p className="text-sm font-semibold text-gray-700 flex items-center gap-2">
             Total Ventas QR
          </p>
          <p className="text-2xl font-bold text-gray-900 mt-2">
            Bs. {(totalQRSales || 0).toFixed(2)}
          </p>
        </div>
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-200 flex flex-col items-center justify-center text-center">
          <p className="text-sm font-semibold text-gray-700 flex items-center gap-2">
             Total Ventas Efectivo
          </p>
          <p className="text-2xl font-bold text-gray-900 mt-2">
            Bs. {(totalCashSales || 0).toFixed(2)}
          </p>
        </div>
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-200 flex flex-col items-center justify-center text-center">
           <p className="text-sm font-semibold text-gray-700 flex items-center gap-2">
             Ventas Realizadas
          </p>
          <p className="text-2xl font-bold text-gray-900 mt-2">
            {sales.length}
          </p>
        </div>
        <div className="bg-amber-50/70 p-6 rounded-2xl shadow-sm border border-amber-200 flex flex-col items-center justify-center text-center">
          <p className="text-sm font-semibold text-amber-800 flex items-center gap-2">
             Total Descuentos
          </p>
          <p className="text-2xl font-bold text-amber-700 mt-2">
            Bs. {totalDiscountsAmount.toFixed(2)}
          </p>
          <p className="text-xs text-amber-700/80 mt-1">
            {discountedSalesCount} venta(s) con desc.
          </p>
        </div>
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-200 flex flex-col items-center justify-center text-center">
          <p className="text-sm font-semibold text-gray-700 flex items-center gap-2">
             Total Neto
          </p>
          <p className="text-2xl font-bold text-gray-900 mt-2">
            Bs. {(totalSalesAmount || 0).toFixed(2)}
          </p>
        </div>
      </div>
        );
      })()}

      {/* Category Breakdown */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
        <div className="bg-slate-50 px-6 py-3 border-b border-gray-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
          <h2 className="font-semibold text-gray-800">Por categoría</h2>
          <p className="text-xs text-gray-500">En pagos mixtos el reparto es proporcional</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-gray-50 text-gray-600 font-medium border-b border-gray-200">
              <tr>
                <th className="px-6 py-3">Categoría</th>
                <th className="px-6 py-3 text-right">Efectivo</th>
                <th className="px-6 py-3 text-right">QR</th>
                <th className="px-6 py-3 text-right">Total</th>
                <th className="px-6 py-3 text-right">Cantidad de ítems</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {categoryReport.rows.map((row) => {
                const isSelectable =
                  hasAdminAccess && (row.category === 'Perfumes' || row.category === 'Skincare');
                const isSelected = isSelectable && selectedAnalyticsCategory === row.category;
                return (
                  <tr
                    key={row.category}
                    onClick={
                      isSelectable
                        ? () => setSelectedAnalyticsCategory(row.category as 'Perfumes' | 'Skincare')
                        : undefined
                    }
                    className={`${isSelectable ? 'cursor-pointer' : ''} ${
                      isSelected ? 'bg-teal-50/60' : 'hover:bg-gray-50'
                    }`}
                  >
                    <td className="px-6 py-3 font-medium text-gray-900">
                      <span className="inline-flex items-center gap-2">
                        {row.category}
                        {isSelected && (
                          <span className="text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-teal-100 text-teal-800">
                            Detalle activo
                          </span>
                        )}
                      </span>
                    </td>
                    <td className="px-6 py-3 text-right text-gray-700">Bs. {row.cash.toFixed(2)}</td>
                    <td className="px-6 py-3 text-right text-gray-700">Bs. {row.qr.toFixed(2)}</td>
                    <td className="px-6 py-3 text-right font-semibold text-gray-900">Bs. {row.total.toFixed(2)}</td>
                    <td className="px-6 py-3 text-right text-gray-700">{row.itemCount}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* New Commercial Analytics Sections (Admin Only) */}
      {hasAdminAccess && salesAnalytics && (
        <>
      {/* Top 10 Best-Selling Products (General) */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
        <div className="bg-slate-50 px-6 py-3 border-b border-gray-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
          <h2 className="font-semibold text-gray-800 flex items-center gap-2">
            <Trophy className="w-4 h-4 text-amber-500" />
            Top 10 Productos Más Vendidos
          </h2>
          <p className="text-xs text-gray-500">
            Ordenado por unidades vendidas · Importe neto con descuentos aplicados
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-gray-50 text-gray-600 font-medium border-b border-gray-200">
              <tr>
                <th className="px-4 py-2.5 w-12 text-center">#</th>
                <th className="px-4 py-2.5">Producto</th>
                <th className="px-4 py-2.5">Marca</th>
                <th className="px-4 py-2.5">Categoría</th>
                <th className="px-4 py-2.5 text-right">Unidades</th>
                <th className="px-4 py-2.5 text-right">Importe neto</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {salesAnalytics.topProducts.map((item) => (
                <tr key={item.key} className="hover:bg-gray-50">
                  <td className="px-4 py-2.5 text-center font-bold text-gray-700">
                    {item.rank === 1 ? (
                      <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-amber-100 text-amber-800 text-xs">
                        1
                      </span>
                    ) : (
                      item.rank
                    )}
                  </td>
                  <td className="px-4 py-2.5">
                    <div className="font-medium text-gray-900">{item.name}</div>
                    {item.category === 'Perfumes' && (
                      <span
                        className={`inline-block mt-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                          item.isDecant
                            ? 'bg-purple-100 text-purple-800'
                            : 'bg-teal-50 text-teal-700'
                        }`}
                      >
                        {item.presentationLabel}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-gray-600">{item.brand}</td>
                  <td className="px-4 py-2.5">
                    <span
                      className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                        item.category === 'Perfumes'
                          ? 'bg-purple-50 text-purple-700'
                          : item.category === 'Skincare'
                            ? 'bg-teal-50 text-teal-700'
                            : 'bg-gray-100 text-gray-700'
                      }`}
                    >
                      {item.category}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-right font-bold text-gray-900">
                    {item.unitsSold}
                  </td>
                  <td className="px-4 py-2.5 text-right font-semibold text-teal-700 whitespace-nowrap">
                    Bs. {item.revenue.toFixed(2)}
                  </td>
                </tr>
              ))}
              {salesAnalytics.topProducts.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-6 py-6 text-center text-gray-500 text-sm">
                    No hay productos vendidos en el período seleccionado.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Category Deep-Dive Analytics (Perfumes & Skincare) */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
        <div className="bg-slate-50 px-4 sm:px-6 py-3 border-b border-gray-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="font-semibold text-gray-800">Análisis Detallado por Categoría</h2>
            <p className="text-xs text-gray-500">
              Mismo período seleccionado · Sin mezclar unidades de Perfumes y Skincare
            </p>
          </div>
          <div className="inline-flex rounded-lg border border-gray-200 bg-white p-1 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setSelectedAnalyticsCategory('Perfumes')}
              className={`px-3 py-1.5 rounded-md text-xs sm:text-sm font-semibold flex items-center gap-1.5 transition-colors ${
                selectedAnalyticsCategory === 'Perfumes'
                  ? 'bg-purple-600 text-white shadow-sm'
                  : 'text-gray-600 hover:bg-gray-100'
              }`}
            >
              <Droplets className="w-4 h-4" />
              Perfumes
            </button>
            <button
              type="button"
              onClick={() => setSelectedAnalyticsCategory('Skincare')}
              className={`px-3 py-1.5 rounded-md text-xs sm:text-sm font-semibold flex items-center gap-1.5 transition-colors ${
                selectedAnalyticsCategory === 'Skincare'
                  ? 'bg-teal-600 text-white shadow-sm'
                  : 'text-gray-600 hover:bg-gray-100'
              }`}
            >
              <Sparkles className="w-4 h-4" />
              Skincare
            </button>
          </div>
        </div>

        {selectedAnalyticsCategory === 'Perfumes' ? (
          <div className="p-4 sm:p-6 space-y-6">
            {/* Sealed vs Decants Summary */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-xl border border-teal-200 bg-teal-50/40 p-4">
                <p className="text-xs font-bold uppercase tracking-wider text-teal-800">
                  Frascos sellados
                </p>
                <div className="mt-2 flex items-baseline justify-between gap-2">
                  <p className="text-2xl font-extrabold text-gray-900">
                    {salesAnalytics.perfumes.sealed.unitsSold}{' '}
                    <span className="text-sm font-medium text-gray-600">frasco(s)</span>
                  </p>
                  <p className="text-sm font-bold text-teal-700">
                    Bs. {salesAnalytics.perfumes.sealed.revenue.toFixed(2)}
                  </p>
                </div>
              </div>

              <div className="rounded-xl border border-purple-200 bg-purple-50/40 p-4">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold uppercase tracking-wider text-purple-800">
                    Decants
                  </p>
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-purple-100 text-purple-800">
                    {salesAnalytics.perfumes.decants.shareOfPerfumeUnitsPercent.toFixed(1)}% de unidades comerciales
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-2xl font-extrabold text-gray-900">
                    {salesAnalytics.perfumes.decants.unitsSold}{' '}
                    <span className="text-sm font-medium text-gray-600">
                      unidad(es) · {salesAnalytics.perfumes.decants.totalMl} ml
                    </span>
                  </p>
                  <p className="text-sm font-bold text-purple-700">
                    Bs. {salesAnalytics.perfumes.decants.revenue.toFixed(2)}
                  </p>
                </div>
                <p className="text-[11px] text-gray-500 mt-1">
                  Comparación sobre {salesAnalytics.perfumes.totalCommercialUnits} unidades comerciales de perfumes (frascos sellados + decants).
                </p>
              </div>
            </div>

            {/* Decants Rankings: By Size + By Perfume */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* By Size */}
              <div className="border border-gray-200 rounded-xl overflow-hidden">
                <div className="bg-gray-50 px-4 py-2.5 border-b border-gray-200 flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-gray-800">Decants por tamaño</h3>
                  {salesAnalytics.perfumes.decants.topSize && (
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-100 text-purple-800">
                      Top: {salesAnalytics.perfumes.decants.topSize.label}
                    </span>
                  )}
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs sm:text-sm text-left">
                    <thead className="bg-gray-50/70 text-gray-600 border-b border-gray-200">
                      <tr>
                        <th className="px-3 py-2">Tamaño</th>
                        <th className="px-3 py-2 text-right">Unid.</th>
                        <th className="px-3 py-2 text-right">ml</th>
                        <th className="px-3 py-2 text-right">%</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {salesAnalytics.perfumes.decants.bySize.map((sz, idx) => (
                        <tr
                          key={sz.size}
                          className={
                            idx === 0 && sz.unitsSold > 0 ? 'bg-purple-50/50 font-semibold' : ''
                          }
                        >
                          <td className="px-3 py-2 text-gray-900">
                            {sz.label}
                            {idx === 0 && sz.unitsSold > 0 && (
                              <span className="ml-1.5 text-[10px] font-bold text-purple-700">#1</span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right text-gray-900">{sz.unitsSold}</td>
                          <td className="px-3 py-2 text-right text-gray-600">{sz.totalMl} ml</td>
                          <td className="px-3 py-2 text-right text-gray-600">
                            {sz.shareOfDecantsPercent.toFixed(0)}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* By Perfume */}
              <div className="lg:col-span-2 border border-gray-200 rounded-xl overflow-hidden">
                <div className="bg-gray-50 px-4 py-2.5 border-b border-gray-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                  <h3 className="text-sm font-semibold text-gray-800">
                    Decants más vendidos por perfume
                  </h3>
                  {salesAnalytics.perfumes.decants.topDecantPerfume && (
                    <span className="text-xs font-semibold text-purple-700">
                      Líder en decants: {salesAnalytics.perfumes.decants.topDecantPerfume.name} (
                      {salesAnalytics.perfumes.decants.topDecantPerfume.unitsSold} u ·{' '}
                      {salesAnalytics.perfumes.decants.topDecantPerfume.totalMl} ml)
                    </span>
                  )}
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs sm:text-sm text-left">
                    <thead className="bg-gray-50/70 text-gray-600 border-b border-gray-200">
                      <tr>
                        <th className="px-3 py-2 w-10 text-center">#</th>
                        <th className="px-3 py-2">Perfume</th>
                        <th className="px-3 py-2">Marca</th>
                        <th className="px-3 py-2">Presentación</th>
                        <th className="px-3 py-2 text-right">Unidades</th>
                        <th className="px-3 py-2 text-right">ml</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {salesAnalytics.perfumes.decants.byPerfume.map((row) => (
                        <tr key={`${row.productId}-${row.size}`} className="hover:bg-gray-50">
                          <td className="px-3 py-2 text-center font-bold text-gray-700">{row.rank}</td>
                          <td className="px-3 py-2 font-medium text-gray-900">{row.name}</td>
                          <td className="px-3 py-2 text-gray-600">{row.brand}</td>
                          <td className="px-3 py-2">
                            <span className="px-2 py-0.5 rounded-full bg-purple-100 text-purple-800 text-[11px] font-semibold">
                              {row.sizeLabel}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-right font-bold text-gray-900">
                            {row.unitsSold}
                          </td>
                          <td className="px-3 py-2 text-right text-gray-600">{row.totalMl} ml</td>
                        </tr>
                      ))}
                      {salesAnalytics.perfumes.decants.byPerfume.length === 0 && (
                        <tr>
                          <td colSpan={6} className="px-4 py-6 text-center text-gray-500">
                            No se registraron ventas de decants en este período.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="p-4 sm:p-6 space-y-6">
            {/* Skincare General Indicators */}
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
              <div className="rounded-xl border border-teal-200 bg-teal-50/40 p-3.5">
                <p className="text-[11px] font-semibold uppercase text-teal-800">Unidades Skincare</p>
                <p className="text-xl font-extrabold text-gray-900 mt-1">
                  {salesAnalytics.skincare.summary.totalUnitsSold}
                </p>
              </div>
              <div className="rounded-xl border border-gray-200 bg-gray-50/50 p-3.5">
                <p className="text-[11px] font-semibold uppercase text-gray-600">Importe Neto</p>
                <p className="text-xl font-extrabold text-teal-700 mt-1">
                  Bs. {salesAnalytics.skincare.summary.totalRevenue.toFixed(2)}
                </p>
              </div>
              <div className="rounded-xl border border-gray-200 bg-gray-50/50 p-3.5">
                <p className="text-[11px] font-semibold uppercase text-gray-600">Prod. diferentes</p>
                <p className="text-xl font-extrabold text-gray-900 mt-1">
                  {salesAnalytics.skincare.summary.distinctProductsCount}
                </p>
              </div>
              <div className="rounded-xl border border-gray-200 bg-gray-50/50 p-3.5">
                <p className="text-[11px] font-semibold uppercase text-gray-600">Marca líder</p>
                <p className="text-sm font-bold text-gray-900 mt-1 truncate">
                  {salesAnalytics.skincare.summary.topBrand
                    ? `${salesAnalytics.skincare.summary.topBrand.brand} (${salesAnalytics.skincare.summary.topBrand.unitsSold} u)`
                    : '—'}
                </p>
              </div>
              <div className="col-span-2 lg:col-span-1 rounded-xl border border-amber-200 bg-amber-50/50 p-3.5">
                <p className="text-[11px] font-semibold uppercase text-amber-800">Producto #1</p>
                <p className="text-sm font-bold text-gray-900 mt-1 truncate">
                  {salesAnalytics.skincare.summary.topProduct
                    ? `${salesAnalytics.skincare.summary.topProduct.name} (${salesAnalytics.skincare.summary.topProduct.unitsSold} u)`
                    : '—'}
                </p>
              </div>
            </div>

            {/* Top 10 Skincare Products */}
            <div className="border border-gray-200 rounded-xl overflow-hidden">
              <div className="bg-gray-50 px-4 py-2.5 border-b border-gray-200 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-gray-800">
                  Top 10 Productos de Skincare Más Vendidos
                </h3>
                <span className="text-xs text-gray-500">% participación sobre unidades de Skincare</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs sm:text-sm text-left">
                  <thead className="bg-gray-50/70 text-gray-600 border-b border-gray-200">
                    <tr>
                      <th className="px-3 py-2 w-12 text-center">#</th>
                      <th className="px-3 py-2">Producto</th>
                      <th className="px-3 py-2">Marca</th>
                      <th className="px-3 py-2 text-right">Unidades</th>
                      <th className="px-3 py-2 text-right">Importe neto</th>
                      <th className="px-3 py-2 text-right">Participación</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {salesAnalytics.skincare.topProducts.map((item) => (
                      <tr
                        key={item.productId}
                        className={item.rank === 1 ? 'bg-amber-50/40' : 'hover:bg-gray-50'}
                      >
                        <td className="px-3 py-2 text-center font-bold text-gray-700">
                          {item.rank === 1 ? (
                            <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[11px]">
                              #1
                            </span>
                          ) : (
                            item.rank
                          )}
                        </td>
                        <td className="px-3 py-2 font-medium text-gray-900">{item.name}</td>
                        <td className="px-3 py-2 text-gray-600">{item.brand}</td>
                        <td className="px-3 py-2 text-right font-bold text-gray-900">
                          {item.unitsSold}
                        </td>
                        <td className="px-3 py-2 text-right font-semibold text-teal-700 whitespace-nowrap">
                          Bs. {item.revenue.toFixed(2)}
                        </td>
                        <td className="px-3 py-2 text-right text-gray-600">
                          {item.shareOfUnitsPercent.toFixed(1)}%
                        </td>
                      </tr>
                    ))}
                    {salesAnalytics.skincare.topProducts.length === 0 && (
                      <tr>
                        <td colSpan={6} className="px-4 py-6 text-center text-gray-500">
                          No se registraron ventas de Skincare en este período.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Skincare Brands + Real Sub-Categories */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="border border-gray-200 rounded-xl overflow-hidden">
                <div className="bg-gray-50 px-4 py-2.5 border-b border-gray-200">
                  <h3 className="text-sm font-semibold text-gray-800">
                    Marcas de Skincare Más Vendidas
                  </h3>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs sm:text-sm text-left">
                    <thead className="bg-gray-50/70 text-gray-600 border-b border-gray-200">
                      <tr>
                        <th className="px-3 py-2 w-10 text-center">#</th>
                        <th className="px-3 py-2">Marca</th>
                        <th className="px-3 py-2 text-right">Unidades</th>
                        <th className="px-3 py-2 text-right">Prod.</th>
                        <th className="px-3 py-2 text-right">Importe</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {salesAnalytics.skincare.topBrands.map((b) => (
                        <tr key={b.brand} className="hover:bg-gray-50">
                          <td className="px-3 py-2 text-center font-bold text-gray-700">{b.rank}</td>
                          <td className="px-3 py-2 font-medium text-gray-900">{b.brand}</td>
                          <td className="px-3 py-2 text-right font-bold text-gray-900">{b.unitsSold}</td>
                          <td className="px-3 py-2 text-right text-gray-600">
                            {b.distinctProductsCount}
                          </td>
                          <td className="px-3 py-2 text-right font-semibold text-teal-700 whitespace-nowrap">
                            Bs. {b.revenue.toFixed(2)}
                          </td>
                        </tr>
                      ))}
                      {salesAnalytics.skincare.topBrands.length === 0 && (
                        <tr>
                          <td colSpan={5} className="px-4 py-6 text-center text-gray-500">
                            Sin marcas registradas en el período.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="border border-gray-200 rounded-xl overflow-hidden">
                <div className="bg-gray-50 px-4 py-2.5 border-b border-gray-200">
                  <h3 className="text-sm font-semibold text-gray-800">
                    Categorías de Skincare (según inventario)
                  </h3>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs sm:text-sm text-left">
                    <thead className="bg-gray-50/70 text-gray-600 border-b border-gray-200">
                      <tr>
                        <th className="px-3 py-2">Categoría</th>
                        <th className="px-3 py-2 text-right">Unidades</th>
                        <th className="px-3 py-2 text-right">Prod.</th>
                        <th className="px-3 py-2 text-right">Importe</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {salesAnalytics.skincare.bySubCategory.map((sc) => (
                        <tr key={sc.category} className="hover:bg-gray-50">
                          <td className="px-3 py-2 font-medium text-gray-900">{sc.category}</td>
                          <td className="px-3 py-2 text-right font-bold text-gray-900">{sc.unitsSold}</td>
                          <td className="px-3 py-2 text-right text-gray-600">
                            {sc.distinctProductsCount}
                          </td>
                          <td className="px-3 py-2 text-right font-semibold text-teal-700 whitespace-nowrap">
                            Bs. {sc.revenue.toFixed(2)}
                          </td>
                        </tr>
                      ))}
                      {salesAnalytics.skincare.bySubCategory.length === 0 && (
                        <tr>
                          <td colSpan={4} className="px-4 py-6 text-center text-gray-500">
                            Sin categorías registradas en el período.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            {/* Skincare Daily Evolution */}
            {salesAnalytics.skincare.dailyEvolution.length > 1 && (
              <div className="border border-gray-200 rounded-xl overflow-hidden">
                <div className="bg-gray-50 px-4 py-2.5 border-b border-gray-200">
                  <h3 className="text-sm font-semibold text-gray-800">
                    Evolución diaria de Skincare en el período
                  </h3>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs sm:text-sm text-left">
                    <thead className="bg-gray-50/70 text-gray-600 border-b border-gray-200">
                      <tr>
                        <th className="px-3 py-2">Fecha</th>
                        <th className="px-3 py-2 text-right">Ventas</th>
                        <th className="px-3 py-2 text-right">Unidades</th>
                        <th className="px-3 py-2 text-right">Importe neto</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {salesAnalytics.skincare.dailyEvolution.map((day) => (
                        <tr key={day.date} className="hover:bg-gray-50">
                          <td className="px-3 py-2 font-medium text-gray-900">{day.date}</td>
                          <td className="px-3 py-2 text-right text-gray-600">{day.salesCount}</td>
                          <td className="px-3 py-2 text-right font-bold text-gray-900">
                            {day.unitsSold}
                          </td>
                          <td className="px-3 py-2 text-right font-semibold text-teal-700 whitespace-nowrap">
                            Bs. {day.revenue.toFixed(2)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
        </>
      )}

      <ConfirmModal
        isOpen={isDeleteModalOpen}
        title="Anular Venta"
        message="¿Estás seguro de anular esta venta? Se eliminará el registro financiero y se devolverá el stock al inventario, registrándose como una ENTRADA en el Kárdex."
        confirmText="Anular Venta"
        onConfirm={confirmDelete}
        onCancel={() => {
          setIsDeleteModalOpen(false);
          setSaleToDelete(null);
        }}
      />

      {/* Sales Table */}
      <div className="bg-white rounded-lg shadow overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-gray-50 text-gray-600 font-medium border-b border-gray-200">
              <tr>
                <th className="px-4 py-4">Fecha y Hora</th>
                <th className="px-4 py-4">Vendedor</th>
                <th className="px-4 py-4">Cliente</th>
                <th className="px-4 py-4">Productos</th>
                <th className="px-4 py-4">Pago</th>
                <th className="px-4 py-4 text-right">Subtotal</th>
                <th className="px-4 py-4 text-right">Descuento</th>
                <th className="px-4 py-4">Motivo</th>
                <th className="px-4 py-4 text-right">Total cobrado</th>
                <th className="px-4 py-4 text-center">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {sales.map((sale) => {
                const discountInfo = resolveSaleDiscountInfo(sale);
                const hasDiscount = discountInfo.discount !== null && discountInfo.discount > 0;
                return (
                <tr key={sale.id} className={`hover:bg-gray-50 ${hasDiscount ? 'bg-amber-50/30' : ''}`}>
                  <td className="px-4 py-4 whitespace-nowrap text-gray-500 text-xs">
                    {new Date(sale.date).toLocaleString()}
                  </td>
                  <td className="px-4 py-4 text-gray-600">
                    {sale.userName || '—'}
                  </td>
                  <td className="px-4 py-4 text-gray-600">
                    {sale.clientName}
                  </td>
                  <td className="px-4 py-4 text-gray-500 text-xs">
                    <ul className="list-disc list-inside">
                      {sale.items.map((item, idx) => (
                        <li key={idx}>{item.quantity}x {item.name}</li>
                      ))}
                    </ul>
                  </td>
                  <td className="px-4 py-4">
                    <div className="flex flex-col gap-1 items-start">
                      <span className={`px-2 py-1 rounded-full text-xs font-medium ${
                        sale.paymentMethod === 'QR' ? 'bg-purple-100 text-purple-800' :
                        sale.paymentMethod === 'Mixto' ? 'bg-blue-100 text-blue-800' :
                        'bg-green-100 text-green-800'
                      }`}>
                        {sale.paymentMethod}
                      </span>
                      {sale.paymentMethod === 'Mixto' && (
                        <div className="text-[10px] text-gray-500 whitespace-nowrap">
                          EF: {sale.amountCash} | QR: {sale.amountQR}
                        </div>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-4 text-right text-gray-600 whitespace-nowrap">
                    {discountInfo.subtotal !== null ? `Bs. ${discountInfo.subtotal.toFixed(2)}` : '—'}
                  </td>
                  <td className="px-4 py-4 text-right whitespace-nowrap">
                    {discountInfo.discount === null ? (
                      <span className="text-gray-400">—</span>
                    ) : hasDiscount ? (
                      <div className="inline-flex flex-col items-end">
                        <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold text-xs">
                          -Bs. {discountInfo.discount.toFixed(2)}
                        </span>
                        <span className="text-[11px] text-amber-700 font-medium mt-0.5">
                          {discountInfo.discountPercent !== null
                            ? `${discountInfo.discountPercent.toFixed(1)}%`
                            : '—'}
                        </span>
                      </div>
                    ) : (
                      <span className="text-gray-400 text-xs">Bs. 0.00</span>
                    )}
                  </td>
                  <td className="px-4 py-4 text-xs text-gray-600 max-w-[180px] break-words">
                    {discountInfo.reason || '—'}
                  </td>
                  <td className="px-4 py-4 text-right font-bold text-teal-600 whitespace-nowrap">
                    Bs. {discountInfo.total.toFixed(2)}
                  </td>
                  <td className="px-4 py-4 text-center">
                    <div className="flex items-center justify-center gap-1">
                      {sale.status !== 'PENDING_QR' && (
                        <button
                          onClick={() => handleReprint(sale)}
                          className="p-1.5 text-gray-500 hover:text-teal-600 hover:bg-teal-50 rounded-full transition-colors"
                          title="Reimprimir ticket"
                        >
                          <Printer className="w-4 h-4" />
                        </button>
                      )}
                      {isAdmin && (
                        <button
                          onClick={() => handleDeleteClick(sale)}
                          className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-full transition-colors"
                          title="Anular venta y devolver stock"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
                );
              })}
              {sales.length === 0 && (
                <tr>
                  <td colSpan={10} className="px-6 py-8 text-center text-gray-500">
                    No se encontraron ventas para los filtros seleccionados.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export default SalesReport;
