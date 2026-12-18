import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  PackagePlus,
  Search,
  Plus,
  Trash2,
  Ban,
  History,
  Calendar,
  User as UserIcon,
  FileText,
  X,
  AlertTriangle,
} from 'lucide-react';
import { Delivery, DeliveryItem, DeliveryVariationType, InventoryItem } from '../types';
import { createDelivery, getDeliveries, voidDelivery } from '../services/db';
import { useAuth } from '../context/AuthContext';
import { useInventory } from '../context/InventoryContext';
import { useToast } from '../context/ToastContext';
import ConfirmModal from '../components/ConfirmModal';
import { normalizeText } from '../utils/textUtils';
import {
  MIN_VOID_REASON_LENGTH,
  applyDeliveryToInventoryItems,
  getAvailableVariationsForProduct,
  getProductStockForVariation,
  getVariationLabel,
  toDateTimeLocalValue,
  validateVoidReason,
} from '../utils/deliveries';

const formatDeliveryDateTime = (isoDate: string): { dateLabel: string; timeLabel: string } => {
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) {
    return { dateLabel: isoDate, timeLabel: '' };
  }
  return {
    dateLabel: parsed.toLocaleDateString('es-BO', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }),
    timeLabel: parsed.toLocaleTimeString('es-BO', {
      hour: '2-digit',
      minute: '2-digit',
    }),
  };
};

const Entregas: React.FC = () => {
  const { user, isAdmin } = useAuth();
  const { inventory, updateMultipleLocalInventoryItems } = useInventory();
  const { showToast } = useToast();

  // Form state
  const [dateInput, setDateInput] = useState<string>(() => toDateTimeLocalValue());
  const [note, setNote] = useState<string>('');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [selectedProduct, setSelectedProduct] = useState<InventoryItem | null>(null);
  const [variationType, setVariationType] = useState<DeliveryVariationType>('sealed');
  const [quantity, setQuantity] = useState<string>('1');
  const [draftItems, setDraftItems] = useState<DeliveryItem[]>([]);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [isConfirmOpen, setIsConfirmOpen] = useState<boolean>(false);

  // History state
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [isLoadingHistory, setIsLoadingHistory] = useState<boolean>(false);

  // Void modal state
  const [deliveryToVoid, setDeliveryToVoid] = useState<Delivery | null>(null);
  const [voidReason, setVoidReason] = useState<string>('');
  const [isVoiding, setIsVoiding] = useState<boolean>(false);

  const loadDeliveries = useCallback(async () => {
    setIsLoadingHistory(true);
    try {
      const data = await getDeliveries(50);
      setDeliveries(data);
    } catch (error) {
      console.error('Error loading deliveries:', error);
      showToast('Error al cargar el historial de entregas', 'error');
    } finally {
      setIsLoadingHistory(false);
    }
  }, [showToast]);

  useEffect(() => {
    if (isAdmin) {
      loadDeliveries();
    }
  }, [isAdmin, loadDeliveries]);

  const searchResults = useMemo(() => {
    const normalized = normalizeText(searchTerm);
    if (!normalized) return [];
    const tokens = normalized.split(' ').filter(Boolean);
    return inventory
      .filter((item) => {
        const haystack = normalizeText(
          `${item.name} ${item.brand || ''} ${item.capacity || ''} ${item.barcode || ''}`
        );
        return tokens.every((token) => haystack.includes(token));
      })
      .slice(0, 8);
  }, [inventory, searchTerm]);

  const availableVariations = useMemo(() => {
    return getAvailableVariationsForProduct(selectedProduct);
  }, [selectedProduct]);

  const totalDraftUnits = useMemo(() => {
    return draftItems.reduce((sum, item) => sum + item.quantity, 0);
  }, [draftItems]);

  if (!isAdmin) {
    return <div className="p-4 text-center text-red-500">Acceso denegado</div>;
  }

  const handleSelectProduct = (product: InventoryItem) => {
    setSelectedProduct(product);
    setVariationType('sealed');
    setQuantity('1');
    setSearchTerm('');
  };

  const handleAddDraftItem = () => {
    if (!selectedProduct) {
      showToast('Selecciona un producto primero', 'error');
      return;
    }

    const parsedQty = Number(quantity);
    if (!Number.isInteger(parsedQty) || parsedQty <= 0) {
      showToast('La cantidad debe ser un número entero mayor a 0', 'error');
      return;
    }

    if (!availableVariations.includes(variationType)) {
      showToast('El tipo de presentación seleccionado no está habilitado para este producto', 'error');
      return;
    }

    setDraftItems((prev) => {
      const existingIndex = prev.findIndex(
        (item) => item.productId === selectedProduct.id && item.variationType === variationType
      );
      if (existingIndex !== -1) {
        return prev.map((item, idx) =>
          idx === existingIndex ? { ...item, quantity: item.quantity + parsedQty } : item
        );
      }
      return [
        ...prev,
        {
          productId: selectedProduct.id,
          name: selectedProduct.name,
          categoryType: selectedProduct.categoryType || '',
          variationType,
          quantity: parsedQty,
        },
      ];
    });

    setSelectedProduct(null);
    setVariationType('sealed');
    setQuantity('1');
  };

  const handleUpdateDraftQuantity = (index: number, rawValue: string) => {
    const parsed = Number(rawValue);
    if (!Number.isInteger(parsed) || parsed <= 0) return;
    setDraftItems((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, quantity: parsed } : item))
    );
  };

  const handleRemoveDraftItem = (index: number) => {
    setDraftItems((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleConfirmRegister = async () => {
    if (!user || draftItems.length === 0 || isSubmitting) return;

    setIsSubmitting(true);
    try {
      const isoDate = dateInput ? new Date(dateInput).toISOString() : new Date().toISOString();
      const created = await createDelivery(draftItems, note, isoDate, {
        id: user.id,
        name: user.name,
      });

      const updatedLocal = applyDeliveryToInventoryItems(inventory, created.items, 'add');
      if (updatedLocal.length > 0) {
        updateMultipleLocalInventoryItems(updatedLocal);
      }

      setDeliveries((prev) =>
        [created, ...prev].sort((a, b) => b.timestamp - a.timestamp)
      );
      setDraftItems([]);
      setNote('');
      setDateInput(toDateTimeLocalValue());
      setSelectedProduct(null);
      setSearchTerm('');
      showToast('Entrega registrada y stock actualizado', 'success');
    } catch (error: unknown) {
      console.error('Error creating delivery:', error);
      const message = error instanceof Error ? error.message : 'Error al registrar la entrega';
      showToast(message, 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const openVoidModal = (delivery: Delivery) => {
    setDeliveryToVoid(delivery);
    setVoidReason('');
  };

  const closeVoidModal = () => {
    if (isVoiding) return;
    setDeliveryToVoid(null);
    setVoidReason('');
  };

  const handleConfirmVoid = async () => {
    if (!user || !deliveryToVoid || isVoiding) return;

    const check = validateVoidReason(voidReason);
    if (!check.valid) {
      showToast(check.error, 'error');
      return;
    }

    setIsVoiding(true);
    try {
      const voided = await voidDelivery(deliveryToVoid.id, check.trimmed, {
        id: user.id,
        name: user.name,
      });

      const updatedLocal = applyDeliveryToInventoryItems(inventory, voided.items, 'subtract');
      if (updatedLocal.length > 0) {
        updateMultipleLocalInventoryItems(updatedLocal);
      }

      setDeliveries((prev) =>
        prev.map((d) => (d.id === voided.id ? voided : d))
      );
      setDeliveryToVoid(null);
      setVoidReason('');
      showToast('Entrega anulada y stock revertido', 'success');
    } catch (error: unknown) {
      console.error('Error voiding delivery:', error);
      const message = error instanceof Error ? error.message : 'Error al anular la entrega';
      showToast(message, 'error');
    } finally {
      setIsVoiding(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
          <PackagePlus className="w-6 h-6 text-teal-600" />
          Entregas y Reposición de Stock
        </h1>
      </div>

      {/* Registration Form */}
      <section className="bg-white rounded-xl shadow-sm border border-gray-200 p-4 sm:p-6 space-y-5">
        <h2 className="text-lg font-semibold text-gray-900">Nueva Entrega</h2>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label htmlFor="delivery-date" className="block text-sm font-medium text-gray-700 mb-1">
              Fecha y hora
            </label>
            <input
              id="delivery-date"
              type="datetime-local"
              value={dateInput}
              onChange={(e) => setDateInput(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>
          <div>
            <label htmlFor="delivery-note" className="block text-sm font-medium text-gray-700 mb-1">
              Nota (opcional)
            </label>
            <input
              id="delivery-note"
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Ej. Pedido proveedor, reposición semanal..."
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>
        </div>

        {/* Product Search */}
        <div className="space-y-3">
          <label htmlFor="delivery-product-search" className="block text-sm font-medium text-gray-700">
            Buscar producto del inventario
          </label>
          <div className="relative">
            <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              id="delivery-product-search"
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Buscar por nombre, marca, capacidad o código de barras..."
              className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>

          {searchTerm.trim() !== '' && (
            <div className="border border-gray-200 rounded-lg divide-y divide-gray-100 max-h-60 overflow-y-auto bg-white shadow-sm">
              {searchResults.length === 0 ? (
                <div className="p-3 text-sm text-gray-500 text-center">
                  No se encontraron productos
                </div>
              ) : (
                searchResults.map((product) => (
                  <button
                    key={product.id}
                    type="button"
                    onClick={() => handleSelectProduct(product)}
                    className="w-full px-3 py-2 flex items-center justify-between gap-3 hover:bg-teal-50 text-left transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {product.image ? (
                        <img
                          src={product.image}
                          alt={product.name}
                          className="w-9 h-9 rounded object-cover border border-gray-200 shrink-0"
                        />
                      ) : (
                        <div className="w-9 h-9 rounded bg-gray-100 border border-gray-200 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-gray-900 truncate">
                          {product.name}
                        </p>
                        <p className="text-xs text-gray-500 truncate">
                          {[product.brand, product.capacity, product.categoryType]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </div>
                    </div>
                    <span className="text-xs font-medium text-gray-600 shrink-0">
                      Stock: {product.units || 0}
                    </span>
                  </button>
                ))
              )}
            </div>
          )}

          {/* Selected product controls */}
          {selectedProduct && (
            <div className="p-3 sm:p-4 bg-teal-50/60 border border-teal-200 rounded-lg flex flex-col md:flex-row md:items-end gap-3">
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-teal-700 uppercase tracking-wide">
                    Producto seleccionado
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedProduct(null)}
                    className="text-gray-400 hover:text-gray-600"
                    title="Quitar selección"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <p className="text-sm font-semibold text-gray-900 truncate mt-0.5">
                  {selectedProduct.name}
                  {selectedProduct.capacity ? ` (${selectedProduct.capacity})` : ''}
                </p>
              </div>

              <div className="w-full md:w-48">
                <label htmlFor="delivery-variation" className="block text-xs font-medium text-gray-700 mb-1">
                  Tipo
                </label>
                <select
                  id="delivery-variation"
                  value={variationType}
                  onChange={(e) => setVariationType(e.target.value as DeliveryVariationType)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                >
                  {availableVariations.map((variation) => (
                    <option key={variation} value={variation}>
                      {getVariationLabel(variation)} (stock: {getProductStockForVariation(selectedProduct, variation)})
                    </option>
                  ))}
                </select>
              </div>

              <div className="w-full md:w-28">
                <label htmlFor="delivery-quantity" className="block text-xs font-medium text-gray-700 mb-1">
                  Cantidad
                </label>
                <input
                  id="delivery-quantity"
                  type="number"
                  min={1}
                  step={1}
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                />
              </div>

              <button
                type="button"
                onClick={handleAddDraftItem}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-teal-600 text-white text-sm font-medium rounded-lg hover:bg-teal-700 transition-colors"
              >
                <Plus className="w-4 h-4" />
                Agregar
              </button>
            </div>
          )}
        </div>

        {/* Editable Draft List */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-gray-800">
              Ítems a registrar ({draftItems.length})
            </h3>
            {draftItems.length > 0 && (
              <span className="text-xs text-gray-500">
                Total unidades: {totalDraftUnits}
              </span>
            )}
          </div>

          {draftItems.length === 0 ? (
            <div className="border border-dashed border-gray-300 rounded-lg p-6 text-center text-sm text-gray-500">
              Busca y agrega productos para armar la entrega.
            </div>
          ) : (
            <div className="border border-gray-200 rounded-lg divide-y divide-gray-100">
              {draftItems.map((item, index) => (
                <div
                  key={`${item.productId}-${item.variationType}`}
                  className="px-3 py-2.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-gray-900 truncate">{item.name}</p>
                    <span className="inline-block text-xs px-2 py-0.5 rounded-full bg-gray-100 text-gray-700 mt-0.5">
                      {getVariationLabel(item.variationType)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <input
                      type="number"
                      min={1}
                      step={1}
                      value={item.quantity}
                      onChange={(e) => handleUpdateDraftQuantity(index, e.target.value)}
                      aria-label={`Cantidad para ${item.name}`}
                      className="w-20 px-2 py-1 border border-gray-300 rounded text-sm text-center focus:outline-none focus:ring-2 focus:ring-teal-500"
                    />
                    <button
                      type="button"
                      onClick={() => handleRemoveDraftItem(index)}
                      className="p-1.5 text-red-500 hover:bg-red-50 rounded transition-colors"
                      title="Quitar ítem"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="flex justify-end pt-2">
            <button
              type="button"
              disabled={draftItems.length === 0 || isSubmitting}
              onClick={() => setIsConfirmOpen(true)}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-teal-600 text-white text-sm font-medium rounded-lg hover:bg-teal-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors shadow-sm"
            >
              <PackagePlus className="w-4 h-4" />
              {isSubmitting ? 'Registrando...' : 'Registrar Entrega'}
            </button>
          </div>
        </div>
      </section>

      {/* Delivery History */}
      <section className="bg-white rounded-xl shadow-sm border border-gray-200 p-4 sm:p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-gray-900 flex items-center gap-2">
            <History className="w-5 h-5 text-teal-600" />
            Historial de Entregas
          </h2>
          <button
            type="button"
            onClick={loadDeliveries}
            disabled={isLoadingHistory}
            className="text-xs font-medium text-teal-600 hover:text-teal-700 disabled:opacity-50"
          >
            {isLoadingHistory ? 'Actualizando...' : 'Actualizar'}
          </button>
        </div>

        {isLoadingHistory && deliveries.length === 0 ? (
          <div className="py-10 flex justify-center">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-teal-600" />
          </div>
        ) : deliveries.length === 0 ? (
          <p className="text-sm text-gray-500 text-center py-8">
            Aún no hay entregas registradas.
          </p>
        ) : (
          <div className="space-y-3">
            {deliveries.map((delivery) => {
              const isVoided = delivery.status === 'VOIDED';
              const { dateLabel, timeLabel } = formatDeliveryDateTime(delivery.date);
              return (
                <article
                  key={delivery.id}
                  className={`border rounded-lg p-4 transition-colors ${
                    isVoided
                      ? 'bg-gray-50 border-gray-200 text-gray-500'
                      : 'bg-white border-gray-200'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                      <span className={`inline-flex items-center gap-1 font-medium ${isVoided ? 'line-through text-gray-500' : 'text-gray-900'}`}>
                        <Calendar className="w-4 h-4 text-gray-400" />
                        {dateLabel} {timeLabel}
                      </span>
                      <span className={`inline-flex items-center gap-1 ${isVoided ? 'line-through' : 'text-gray-600'}`}>
                        <UserIcon className="w-4 h-4 text-gray-400" />
                        {delivery.userName}
                      </span>
                      <span
                        className={`text-xs font-semibold px-2 py-0.5 rounded-full ${
                          isVoided
                            ? 'bg-red-100 text-red-700'
                            : 'bg-green-100 text-green-700'
                        }`}
                      >
                        {isVoided ? 'Anulada' : 'Activa'}
                      </span>
                    </div>

                    {!isVoided && (
                      <button
                        type="button"
                        onClick={() => openVoidModal(delivery)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-red-600 border border-red-200 rounded-md hover:bg-red-50 transition-colors self-start"
                      >
                        <Ban className="w-3.5 h-3.5" />
                        Anular
                      </button>
                    )}
                  </div>

                  {delivery.note && (
                    <p className={`mt-2 text-sm flex items-center gap-1.5 ${isVoided ? 'line-through text-gray-400' : 'text-gray-600'}`}>
                      <FileText className="w-4 h-4 text-gray-400 shrink-0" />
                      {delivery.note}
                    </p>
                  )}

                  <ul className={`mt-3 space-y-1 text-sm ${isVoided ? 'line-through text-gray-400' : 'text-gray-800'}`}>
                    {delivery.items.map((item, idx) => (
                      <li key={`${item.productId}-${item.variationType}-${idx}`} className="flex items-center gap-2">
                        <span className="font-semibold">{item.quantity}×</span>
                        <span>{item.name}</span>
                        <span className="text-xs px-1.5 py-0.5 rounded bg-gray-100 text-gray-600 no-underline">
                          {getVariationLabel(item.variationType)}
                        </span>
                      </li>
                    ))}
                  </ul>

                  {isVoided && delivery.voidReason && (
                    <div className="mt-3 pt-2 border-t border-gray-200 text-xs text-red-700">
                      <span className="font-semibold">Motivo de anulación:</span> {delivery.voidReason}
                      {delivery.voidedBy ? ` · por ${delivery.voidedBy}` : ''}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Register Confirmation Modal */}
      <ConfirmModal
        isOpen={isConfirmOpen}
        title="Confirmar entrega"
        message={`¿Registrar esta entrega con ${draftItems.length} línea(s) y ${totalDraftUnits} unidad(es) en total? El stock se actualizará de inmediato.`}
        confirmText="Registrar"
        cancelText="Cancelar"
        isDestructive={false}
        onConfirm={handleConfirmRegister}
        onCancel={() => setIsConfirmOpen(false)}
      />

      {/* Void Modal with required reason */}
      {deliveryToVoid && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50 backdrop-blur-sm">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md overflow-hidden">
            <div className="px-6 py-4 border-b border-gray-100 flex items-center gap-3 bg-red-50">
              <AlertTriangle className="w-6 h-6 text-red-600" />
              <h2 className="text-lg font-semibold text-red-900">Anular entrega</h2>
            </div>
            <div className="p-6 space-y-3">
              <p className="text-sm text-gray-600">
                Se descontará del inventario todo lo ingresado en esta entrega. Si algún producto ya no tiene stock suficiente, la anulación será rechazada.
              </p>
              <div>
                <label htmlFor="void-reason" className="block text-sm font-medium text-gray-700 mb-1">
                  Motivo de anulación (mínimo {MIN_VOID_REASON_LENGTH} caracteres)
                </label>
                <textarea
                  id="void-reason"
                  rows={3}
                  value={voidReason}
                  onChange={(e) => setVoidReason(e.target.value)}
                  placeholder="Describe el motivo de la anulación..."
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
                />
                <p className="text-xs text-gray-400 mt-1">
                  {voidReason.trim().length}/{MIN_VOID_REASON_LENGTH} caracteres mínimos
                </p>
              </div>
            </div>
            <div className="px-6 py-4 bg-gray-50 border-t border-gray-100 flex justify-end gap-3">
              <button
                type="button"
                onClick={closeVoidModal}
                disabled={isVoiding}
                className="px-4 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-md hover:bg-gray-100 disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmVoid}
                disabled={isVoiding || voidReason.trim().length < MIN_VOID_REASON_LENGTH}
                className="px-4 py-2 text-sm font-medium text-white bg-red-600 rounded-md hover:bg-red-700 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isVoiding ? 'Anulando...' : 'Confirmar anulación'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Entregas;
