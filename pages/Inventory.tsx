import ProductForm from "../components/ProductForm";
import BulkDecantsModal from '../components/inventory/BulkDecantsModal';
import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { TableVirtuoso, Virtuoso } from 'react-virtuoso';
import { InventoryItem } from '../types';
import {
  updateInventoryItem,
  updateInventoryBarcode,
  deleteInventoryItem,
  syncAllToPublicCatalog,
  addProduct,
  adjustProductStock,
  migrateAllPerfumesDecants,
  bulkToggleActiveDecantsSize,
  toggleInventoryVisibility,
} from '../services/db';
import {
  DecantSize,
  getDecantConfig,
  isDecantSizeEnabled,
  comparePerfumesByDecants,
} from '../utils/decants';
import { sealedBottles, compareByRestock } from '../utils/perfumeRestock';
import { calculateDecantPrices } from '../utils/pricing';
import {
  Package,
  Search,
  Trash2,
  Edit3,
  Plus,
  RefreshCw,
  Box,
  Loader2,
  Droplet,
  Barcode as BarcodeIcon,
  Settings,
  Eye,
  EyeOff,
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import Barcode from 'react-barcode';
import { useAuth } from '../context/AuthContext';
import { MIN_ADJUST_DECREASE_REASON_LENGTH, validateAdjustReason } from '../utils/movements';
import { useInventory } from '../context/InventoryContext';
import { useToast } from '../context/ToastContext';
import ConfirmModal from '../components/ConfirmModal';
import { CatalogSettingsModal } from '../components/CatalogSettingsModal';
interface InlineDecantsControlProps {
  product: InventoryItem;
  isAdmin: boolean;
  onUpdate: (updated: InventoryItem) => Promise<void>;
}

const DECANT_SIZES: DecantSize[] = ['5ml', '10ml', '30ml'];

const InlineDecantsControl = ({ product, isAdmin, onUpdate }: InlineDecantsControlProps) => {
  const [isSaving, setIsSaving] = useState(false);
  const [draft5, setDraft5] = useState<string>(String(product.decants5ml ?? 0));
  const [draft10, setDraft10] = useState<string>(String(product.decants10ml ?? 0));
  const [draft30, setDraft30] = useState<string>(String(product.decants30ml ?? 0));

  useEffect(() => {
    setDraft5(String(product.decants5ml ?? 0));
    setDraft10(String(product.decants10ml ?? 0));
    setDraft30(String(product.decants30ml ?? 0));
  }, [product.decants5ml, product.decants10ml, product.decants30ml]);

  if (product.categoryType !== 'Perfumes') return null;

  const cfg = getDecantConfig(product);

  const persistUpdate = async (patch: Partial<InventoryItem>) => {
    setIsSaving(true);
    try {
      const { openedBottleMl: _legacyOpened, ...cleanProduct } = product;
      await onUpdate({ ...cleanProduct, ...patch });
    } finally {
      setIsSaving(false);
    }
  };

  const handleEnableDecants = () => {
    const defaults = calculateDecantPrices(product.sellingPrice || 0);
    persistUpdate({
      hasDecants: true,
      decant5mlEnabled: true,
      decant10mlEnabled: false,
      decant30mlEnabled: false,
      decants5ml: product.decants5ml ?? 0,
      decant5mlPrice: product.decant5mlPrice || defaults['5ml'],
      decant10mlPrice: product.decant10mlPrice || defaults['10ml'],
      decant30mlPrice: product.decant30mlPrice || defaults['30ml'],
    });
  };

  const handleDisableDecants = () => {
    persistUpdate({
      hasDecants: false,
      decant5mlEnabled: false,
      decant10mlEnabled: false,
      decant30mlEnabled: false,
    });
  };

  const handleToggleSize = (size: DecantSize) => {
    const defaults = calculateDecantPrices(product.sellingPrice || 0);
    const next5 = size === '5ml' ? !cfg.enabled5ml : cfg.enabled5ml;
    const next10 = size === '10ml' ? !cfg.enabled10ml : cfg.enabled10ml;
    const next30 = size === '30ml' ? !cfg.enabled30ml : cfg.enabled30ml;
    const anyEnabled = next5 || next10 || next30;

    persistUpdate({
      hasDecants: anyEnabled,
      decant5mlEnabled: next5,
      decant10mlEnabled: next10,
      decant30mlEnabled: next30,
      decants5ml: product.decants5ml ?? 0,
      decants10ml: product.decants10ml ?? 0,
      decants30ml: product.decants30ml ?? 0,
      decant5mlPrice: product.decant5mlPrice || defaults['5ml'],
      decant10mlPrice: product.decant10mlPrice || defaults['10ml'],
      decant30mlPrice: product.decant30mlPrice || defaults['30ml'],
    });
  };

  const commitStock = (size: DecantSize, rawVal: string) => {
    const parsed = Math.max(0, Math.floor(Number(rawVal) || 0));
    if (size === '5ml') {
      setDraft5(String(parsed));
      if (parsed !== (product.decants5ml ?? 0)) persistUpdate({ decants5ml: parsed });
    } else if (size === '10ml') {
      setDraft10(String(parsed));
      if (parsed !== (product.decants10ml ?? 0)) persistUpdate({ decants10ml: parsed });
    } else {
      setDraft30(String(parsed));
      if (parsed !== (product.decants30ml ?? 0)) persistUpdate({ decants30ml: parsed });
    }
  };

  if (!cfg.hasAny) {
    if (!isAdmin) return null;
    return (
      <div className="mt-1.5">
        <button
          type="button"
          onClick={handleEnableDecants}
          disabled={isSaving}
          className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-purple-700 hover:bg-purple-50 border border-dashed border-slate-300 hover:border-purple-200 px-2 py-0.5 rounded-full transition-colors disabled:opacity-50"
          title="Habilitar venta de decants (activa 5ml por defecto)"
        >
          <Droplet className="w-3 h-3" />
          + Decants
        </button>
      </div>
    );
  }

  if (!isAdmin) {
    const activeSizes = DECANT_SIZES.filter((s) => isDecantSizeEnabled(product, s));
    if (activeSizes.length === 0) return null;
    return (
      <div className="flex items-center gap-1.5 flex-wrap mt-1.5">
        {activeSizes.map((size) => {
          const stock = size === '5ml' ? (product.decants5ml ?? 0) : size === '10ml' ? (product.decants10ml ?? 0) : (product.decants30ml ?? 0);
          return (
            <span
              key={size}
              className="inline-flex items-center gap-1 bg-purple-50 text-purple-700 px-2 py-0.5 rounded-full text-[11px] font-medium border border-purple-100"
            >
              <Droplet className="w-2.5 h-2.5" /> {size}: {stock}
            </span>
          );
        })}
      </div>
    );
  }

  return (
    <div className="flex items-center gap-1.5 flex-wrap mt-1.5">
      {DECANT_SIZES.map((size) => {
        const enabled = isDecantSizeEnabled(product, size);
        const draftVal = size === '5ml' ? draft5 : size === '10ml' ? draft10 : draft30;
        const setDraftVal = size === '5ml' ? setDraft5 : size === '10ml' ? setDraft10 : setDraft30;

        return (
          <div
            key={size}
            className={`inline-flex items-center rounded-full border text-[11px] transition-colors ${
              enabled
                ? 'bg-purple-50 border-purple-200 text-purple-800'
                : 'bg-gray-50 border-gray-200 text-gray-400'
            }`}
          >
            <button
              type="button"
              disabled={isSaving}
              onClick={() => handleToggleSize(size)}
              className={`px-2 py-0.5 font-medium rounded-full transition-colors ${
                enabled ? 'text-purple-800 hover:bg-purple-100' : 'text-gray-400 hover:text-gray-600'
              }`}
              title={enabled ? `Desactivar ${size}` : `Activar ${size}`}
            >
              {size}
            </button>
            {enabled && (
              <input
                type="number"
                min="0"
                aria-label={`Stock ${size}`}
                disabled={isSaving}
                value={draftVal}
                onChange={(e) => setDraftVal(e.target.value)}
                onBlur={(e) => commitStock(size, e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.currentTarget.blur();
                  }
                }}
                className="w-11 mr-1 px-1 py-0 text-center text-[11px] font-semibold bg-white text-purple-900 border border-purple-200 rounded-full focus:outline-none focus:ring-1 focus:ring-purple-400"
              />
            )}
          </div>
        );
      })}
      <button
        type="button"
        disabled={isSaving}
        onClick={handleDisableDecants}
        className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-medium text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-full transition-colors disabled:opacity-50"
        title="Deshabilitar todos los decants"
      >
        <X className="w-3 h-3" />
        <span className="hidden sm:inline">Ocultar</span>
      </button>
    </div>
  );
};

const Inventory = () => {
  const { user, isAdmin } = useAuth();
  const { showToast } = useToast();
  const {
    inventory: allProducts,
    isLoading,
    updateLocalInventoryItem,
    updateMultipleLocalInventoryItems,
    removeLocalInventoryItem,
    refreshInventory,
  } = useInventory();

  const [isSyncing, setIsSyncing] = useState(false);
  const [inputValue, setInputValue] = useState('');
  const [activeTab, setActiveTab] = useState<'all' | 'perfumes' | 'decants'>('all');
  const [perfumesSortOrder, setPerfumesSortOrder] = useState<'az' | 'restock'>('az');
  const [decantsSortOrder, setDecantsSortOrder] = useState<'desc' | 'asc'>('desc');

  // Edit State
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editItem, setEditItem] = useState<InventoryItem | null>(null);
  const [isAddProductOpen, setIsAddProductOpen] = useState(false);

  // Modal States
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [itemToDelete, setItemToDelete] = useState<string | null>(null);
  const [isSyncModalOpen, setIsSyncModalOpen] = useState(false);
  const [isCatalogSettingsOpen, setIsCatalogSettingsOpen] = useState(false);
  const [isBulkDecantsOpen, setIsBulkDecantsOpen] = useState(false);

  // Adjust Stock State
  const [isAdjustModalOpen, setIsAdjustModalOpen] = useState(false);
  const [selectedAdjustItem, setSelectedAdjustItem] = useState<InventoryItem | null>(null);
  const [adjustVariationType, setAdjustVariationType] = useState<'sealed' | '5ml' | '10ml' | '30ml'>('sealed');
  const [adjustQuantity, setAdjustQuantity] = useState<number | ''>('');
  const [adjustDate, setAdjustDate] = useState(new Date().toISOString().split('T')[0]);
  const [adjustReason, setAdjustReason] = useState('');




  // Sort products alphabetically (since they come from Context which might not guarantee sorting)
  const sortedProducts = useMemo(() => {
    return [...(allProducts || [])].sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  }, [allProducts]);

  const tabCounts = useMemo(() => {
    const items = allProducts || [];
    let perfumes = 0;
    let decants = 0;
    let pendingMigration = 0;

    for (const p of items) {
      if (p.categoryType === 'Perfumes') {
        perfumes++;
        const cfg = getDecantConfig(p);
        if (cfg.hasAny) decants++;
        if (cfg.needsMigration) pendingMigration++;
      }
    }

    return {
      all: items.length,
      perfumes,
      decants,
      pendingMigration,
    };
  }, [allProducts]);

  const safeToLower = (val: any) => (val ? String(val).toLowerCase() : '');
  const searchLower = safeToLower(inputValue);

  // Filter products synchronously based on active tab, search query, and sort order
  const filteredProducts = useMemo(() => {
    const base = sortedProducts.filter(p => {
      if (activeTab === 'perfumes' && p.categoryType !== 'Perfumes') return false;
      if (activeTab === 'decants') {
        if (p.categoryType !== 'Perfumes' || !getDecantConfig(p).hasAny) return false;
      }

      if (!searchLower) return true;
      return (
        safeToLower(p.name).includes(searchLower) ||
        safeToLower(p.barcode).includes(searchLower) ||
        safeToLower(p.brand).includes(searchLower) ||
        safeToLower((p as any).categoryType).includes(searchLower)
      );
    });

    if (activeTab === 'decants') {
      return [...base].sort((a, b) => comparePerfumesByDecants(a, b, decantsSortOrder));
    }

    if (activeTab === 'perfumes' && isAdmin && perfumesSortOrder === 'restock') {
      return [...base].sort(compareByRestock);
    }

    return base;
  }, [sortedProducts, activeTab, searchLower, decantsSortOrder, isAdmin, perfumesSortOrder]);

  const handleMigrateAllPerfumes = async () => {
    try {
      const result = await migrateAllPerfumesDecants();
      updateMultipleLocalInventoryItems(result.updatedItems);
      showToast(
        `Migración completada: ${result.updatedCount} perfumes actualizados (${result.activeDecantsCount} con decants activos).`,
        'success'
      );
    } catch (error: any) {
      console.error('Error migrating perfumes decants:', error);
      showToast(error.message || 'Error al migrar los perfumes en Firestore.', 'error');
      throw error;
    }
  };

  const handleBulkToggleSize = async (size: DecantSize, enabled: boolean) => {
    try {
      const result = await bulkToggleActiveDecantsSize(size, enabled);
      updateMultipleLocalInventoryItems(result.updatedItems);
      showToast(
        `Se ${enabled ? 'habilitó' : 'deshabilitó'} ${size} en ${result.updatedCount} perfumes con decants activos.`,
        'success'
      );
    } catch (error: any) {
      console.error('Error in bulk decant toggle:', error);
      showToast(error.message || 'Error al aplicar el cambio masivo.', 'error');
      throw error;
    }
  };

  const refreshInventoryLocal = () => refreshInventory();

  // Safe default to prevent length/map crashes on completely undefined inventory
  // const products managed locally now








  const handleOpenAdjust = (product: InventoryItem) => {
    setSelectedAdjustItem(product);
    setAdjustVariationType('sealed');
    setAdjustQuantity('');
    setAdjustDate(new Date().toISOString().split('T')[0]);
    setAdjustReason('');
    setIsAdjustModalOpen(true);
  };

  const handleInlineDecantUpdate = useCallback(async (updatedItem: InventoryItem) => {
    try {
      const saved = await updateInventoryItem(updatedItem);
      updateLocalInventoryItem(saved);
      showToast('Decants actualizados', 'success');
    } catch (error: any) {
      console.error('Error updating decants:', error);
      showToast(error.message || 'Error al actualizar decants', 'error');
    }
  }, [updateLocalInventoryItem, showToast]);

  const handleToggleVisibility = useCallback(async (product: InventoryItem) => {
    const nextHidden = product.hidden !== true;
    try {
      const saved = await toggleInventoryVisibility(product, nextHidden);
      updateLocalInventoryItem(saved);
      showToast(
        nextHidden ? 'Producto ocultado del catálogo público' : 'Producto visible en el catálogo público',
        'success'
      );
    } catch (error: any) {
      console.error('Error toggling product visibility:', error);
      showToast(error.message || 'Error al cambiar visibilidad en catálogo', 'error');
    }
  }, [updateLocalInventoryItem, showToast]);

  const handleAdjustSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAdjustItem || adjustQuantity === '' || !adjustDate) return;

    try {
      const delta = Number(adjustQuantity);
      const reasonCheck = validateAdjustReason(delta, adjustReason);
      if (!reasonCheck.valid) {
        showToast(reasonCheck.error, 'error');
        return;
      }
      await adjustProductStock(
        selectedAdjustItem.id,
        delta,
        adjustDate,
        adjustReason.trim(),
        adjustVariationType,
        user ? { id: user.id, name: user.name } : undefined
      );

      const updatedItem: InventoryItem = { ...selectedAdjustItem };
      if (adjustVariationType === '5ml') {
        updatedItem.decants5ml = (selectedAdjustItem.decants5ml || 0) + delta;
      } else if (adjustVariationType === '10ml') {
        updatedItem.decants10ml = (selectedAdjustItem.decants10ml || 0) + delta;
      } else if (adjustVariationType === '30ml') {
        updatedItem.decants30ml = (selectedAdjustItem.decants30ml || 0) + delta;
      } else {
        updatedItem.units = selectedAdjustItem.units + delta;
      }
      updateLocalInventoryItem(updatedItem);

      setIsAdjustModalOpen(false);
      setSelectedAdjustItem(null);
      showToast('Stock ajustado y registrado en el Kárdex exitosamente', 'success');
    } catch (error: any) {
      console.error('Error adjusting stock:', error);
      showToast(error.message || 'Hubo un error al ajustar el stock.', 'error');
    }
  };

  const handleOpenEdit = (product: InventoryItem) => {
    setEditItem(product);
    setIsEditModalOpen(true);
  };

  const handleUpdateProduct = async (productData: any) => {
    if (!editItem) return;

    try {
      if (!isAdmin) {
        const nextBarcode = productData.barcode ?? '';
        await updateInventoryBarcode(editItem.id, nextBarcode);
        const updatedItem = {
          ...editItem,
          barcode: nextBarcode
        };
        setIsEditModalOpen(false);
        setEditItem(null);
        updateLocalInventoryItem(updatedItem);
        showToast('Código de barras actualizado con éxito', 'success');
        return;
      }

      const { openedBottleMl: _legacyOpened, ...cleanEditItem } = editItem;
      const updatedItem = {
        ...cleanEditItem,
        ...productData
      };
      const saved = await updateInventoryItem(updatedItem);
      setIsEditModalOpen(false);
      setEditItem(null);
      updateLocalInventoryItem(saved);
      showToast('Producto actualizado con éxito', 'success');
    } catch (error) {
      console.error('Error updating product:', error);
      showToast('Hubo un error al actualizar el producto.', 'error');
    }
  };

  const handleSyncPublicCatalog = async () => {
    setIsSyncing(true);
    try {
      showToast('Sincronizando el catálogo público, por favor espera...', 'info');
      const result = await syncAllToPublicCatalog();
      if (result.failed > 0) {
        showToast(`Sincronización terminada: ${result.success} exitosos, ${result.failed} errores. Revisa la consola para detalles.`, 'error');
      } else {
        showToast(`¡Catálogo sincronizado con éxito! (${result.success} productos)`, 'success');
      }
    } catch (error: any) {
      console.error('Error syncing public catalog:', error);
      showToast(`Error crítico al sincronizar: ${error.message || 'Desconocido'}`, 'error');
    } finally {
      setIsSyncing(false);
    }
  };

  const handleDeleteItem = (id: string) => {
    setItemToDelete(id);
    setIsDeleteModalOpen(true);
  };

  const confirmDelete = async () => {
    if (!itemToDelete) return;
    try {
      await deleteInventoryItem(itemToDelete);
      removeLocalInventoryItem(itemToDelete);
      showToast('Registro eliminado del inventario', 'info');
    } catch (error) {
      console.error('Error deleting item:', error);
      showToast('Hubo un error al eliminar el registro.', 'error');
    } finally {
      setIsDeleteModalOpen(false);
      setItemToDelete(null);
    }
  };

  if (isLoading) {
    return (
      <div className="flex justify-center items-center h-64">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-teal-600"></div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <ConfirmModal
        isOpen={isDeleteModalOpen}
        title="Eliminar Registro"
        message="¡ATENCIÓN! Estás a punto de borrar este registro del Inventario General por completo. Únicamente usa esto si añadiste el producto por error. ¿Estás seguro de continuar?"
        confirmText="Eliminar"
        onConfirm={confirmDelete}
        onCancel={() => {
          setIsDeleteModalOpen(false);
          setItemToDelete(null);
        }}
      />

      <ConfirmModal
        isOpen={isSyncModalOpen}
        title="Sincronizar Catálogo"
        message="¿Quieres sincronizar el catálogo público ahora? Esto copiará todos los productos actuales a la vitrina web y puede tomar unos segundos."
        confirmText="Sincronizar"
        isDestructive={false}
        onConfirm={handleSyncPublicCatalog}
        onCancel={() => setIsSyncModalOpen(false)}
      />

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
          <Package className="w-6 h-6 text-teal-600" />
          Inventario Central
        </h1>
        <div className="flex flex-col sm:flex-row flex-wrap gap-2 sm:justify-end w-full sm:w-auto">
          {isAdmin && (
            <>
              <button
                onClick={() => setIsBulkDecantsOpen(true)}
                className="bg-purple-600 text-white px-4 py-2 rounded-md hover:bg-purple-700 flex items-center justify-center gap-2 w-full sm:w-auto transition-colors relative"
                title="Migración global y gestión masiva de decants (5ml, 10ml, 30ml)"
              >
                <SlidersHorizontal className="w-5 h-5" />
                Gestión Decants
                {tabCounts.pendingMigration > 0 && (
                  <span className="ml-1 px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-amber-400 text-amber-950">
                    {tabCounts.pendingMigration}
                  </span>
                )}
              </button>
              <button
                onClick={() => setIsCatalogSettingsOpen(true)}
                className="bg-indigo-600 text-white px-4 py-2 rounded-md hover:bg-indigo-700 flex items-center justify-center gap-2 w-full sm:w-auto transition-colors"
                title="Configuración de Marcas"
              >
                <Settings className="w-5 h-5" />
                Configurar Catálogo
              </button>
              <button
                onClick={() => setIsSyncModalOpen(true)}
                disabled={isSyncing}
                className="bg-amber-600 text-white px-4 py-2 rounded-md hover:bg-amber-700 disabled:opacity-50 flex items-center justify-center gap-2 w-full sm:w-auto"
                title="Sincronizar todos los productos a la Vitrina Pública"
              >
                <RefreshCw className={`w-5 h-5 ${isSyncing ? 'animate-spin' : ''}`} />
                Sincronizar
              </button>
            </>
          )}
          {isAdmin && (
            <button
              onClick={() => setIsAddProductOpen(true)}
              className="bg-teal-600 text-white px-4 py-2 rounded-md hover:bg-teal-700 flex items-center justify-center gap-2 w-full sm:w-auto transition-colors"
            >
              <Plus className="w-5 h-5" />
              Añadir Producto
            </button>
          )}
        </div>
      </div>

      {isCatalogSettingsOpen && (
        <CatalogSettingsModal onClose={() => setIsCatalogSettingsOpen(false)} />
      )}

      {/* Añadir Producto Modal (Fullscreen on mobile, inline/modal on desktop depending on preference, here we make it modal-like for consistency) */}
      {isAddProductOpen && isAdmin && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center md:p-4 z-50 backdrop-blur-sm overflow-y-auto">
          <div className="w-full h-full md:h-auto md:max-w-4xl md:my-8 relative">
          <ProductForm
            onCancelEdit={() => setIsAddProductOpen(false)}
            onAdd={async (product) => {
              try {
                await addProduct(product as any); // Type assertion needed due to Product vs Omit<Product, 'id'> matching
                await refreshInventoryLocal();
                showToast('Producto añadido al inventario exitosamente', 'success');
                setIsAddProductOpen(false);
              } catch (e: any) {
                console.error(e);
                // Propagate the error so ProductForm doesn't clear and shows the specific message
                throw e;
              }
            }}
          />
          </div>
        </div>
      )}

      <div className="bg-white p-4 rounded-lg shadow space-y-4">
        {/* View Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 pb-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('all')}
              className={`px-3.5 py-1.5 rounded-lg text-sm font-medium transition-colors flex items-center gap-2 ${
                activeTab === 'all'
                  ? 'bg-teal-600 text-white shadow-sm'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              Todos
              <span className={`text-xs px-1.5 py-0.5 rounded-full ${activeTab === 'all' ? 'bg-white/20 text-white' : 'bg-white text-gray-600'}`}>
                {tabCounts.all}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('perfumes')}
              className={`px-3.5 py-1.5 rounded-lg text-sm font-medium transition-colors flex items-center gap-2 ${
                activeTab === 'perfumes'
                  ? 'bg-teal-600 text-white shadow-sm'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              Perfumes
              <span className={`text-xs px-1.5 py-0.5 rounded-full ${activeTab === 'perfumes' ? 'bg-white/20 text-white' : 'bg-white text-gray-600'}`}>
                {tabCounts.perfumes}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('decants')}
              className={`px-3.5 py-1.5 rounded-lg text-sm font-medium transition-colors flex items-center gap-2 ${
                activeTab === 'decants'
                  ? 'bg-purple-600 text-white shadow-sm'
                  : 'bg-purple-50 text-purple-700 hover:bg-purple-100 border border-purple-200'
              }`}
            >
              <Droplet className="w-4 h-4" />
              Solo Perfumes con Decants
              <span className={`text-xs px-1.5 py-0.5 rounded-full ${activeTab === 'decants' ? 'bg-white/20 text-white' : 'bg-white text-purple-700'}`}>
                {tabCounts.decants}
              </span>
            </button>
          </div>

          {isAdmin && activeTab === 'perfumes' && (
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-medium text-gray-500">Orden:</span>
              <div className="inline-flex rounded-lg border border-teal-200 bg-teal-50/50 p-0.5">
                <button
                  type="button"
                  onClick={() => setPerfumesSortOrder('az')}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${
                    perfumesSortOrder === 'az'
                      ? 'bg-teal-600 text-white shadow-xs'
                      : 'text-teal-700 hover:bg-teal-100'
                  }`}
                >
                  A-Z
                </button>
                <button
                  type="button"
                  onClick={() => setPerfumesSortOrder('restock')}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${
                    perfumesSortOrder === 'restock'
                      ? 'bg-teal-600 text-white shadow-xs'
                      : 'text-teal-700 hover:bg-teal-100'
                  }`}
                >
                  Reposición
                </button>
              </div>
            </div>
          )}

          {activeTab === 'decants' && (
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-medium text-gray-500">Ordenar por decants:</span>
              <div className="inline-flex rounded-lg border border-purple-200 bg-purple-50/50 p-0.5">
                <button
                  type="button"
                  onClick={() => setDecantsSortOrder('desc')}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                    decantsSortOrder === 'desc'
                      ? 'bg-purple-600 text-white shadow-xs'
                      : 'text-purple-700 hover:bg-purple-100'
                  }`}
                >
                  <ArrowDownWideNarrow className="w-3.5 h-3.5" />
                  Mayor a menor
                </button>
                <button
                  type="button"
                  onClick={() => setDecantsSortOrder('asc')}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                    decantsSortOrder === 'asc'
                      ? 'bg-purple-600 text-white shadow-xs'
                      : 'text-purple-700 hover:bg-purple-100'
                  }`}
                >
                  <ArrowUpNarrowWide className="w-3.5 h-3.5" />
                  Menor a mayor
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="flex flex-col sm:flex-row gap-4 justify-between items-start sm:items-center">
          <div className="relative w-full sm:max-w-md">
            {isLoading ? (
              <Loader2 className="absolute left-3 top-1/2 -translate-y-1/2 text-teal-500 w-5 h-5 animate-spin" />
            ) : (
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 w-5 h-5" />
            )}
            <input
              type="text"
              placeholder={
                activeTab === 'decants'
                  ? 'Buscar en perfumes con decants...'
                  : activeTab === 'perfumes'
                    ? 'Buscar perfumes por nombre, marca o código...'
                    : 'Buscar por código, nombre, marca...'
              }
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.currentTarget.blur();
                }
              }}
              className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-md focus:ring-teal-500 focus:border-teal-500"
            />
          </div>
          {activeTab === 'decants' && (
            <p className="text-xs text-gray-500">
              Mostrando <strong>{filteredProducts.length}</strong> perfumes ordenados de{' '}
              <strong>{decantsSortOrder === 'desc' ? 'mayor a menor' : 'menor a mayor'}</strong> stock de decants (desempate por tamaños activos y stock del perfume).
            </p>
          )}
        </div>
      </div>

      {/* Desktop Table View */}
      <div className="hidden md:block bg-white rounded-lg shadow h-[calc(100vh-250px)]">
        {filteredProducts.length === 0 ? (
          <div className="flex justify-center items-center h-full text-gray-500">
            No se encontraron productos en el inventario.
          </div>
        ) : (
          <TableVirtuoso
            style={{ height: '100%' }}
            data={filteredProducts}
            computeItemKey={(index, item) => item.id}
            components={{
              Table: ({ style, ...props }) => (
                <table {...props} style={{ ...style, width: '100%', textAlign: 'left', fontSize: '0.875rem' }} className="min-w-full" />
              ),
              TableHead: React.forwardRef((props, ref) => (
                <thead {...props} ref={ref} className="bg-gray-50 text-gray-600 font-medium border-b border-gray-200 sticky top-0 z-10" />
              )),
              TableRow: (props: any) => {
                const item = props.item; // virtuso passes item to TableRow if components.TableRow is used
                let bgClass = "hover:bg-gray-50";
                if (item) {
                  if (item.units === 0) bgClass = "bg-red-50 hover:bg-red-100/50";
                  else if (item.units > 0 && item.units <= 2) bgClass = "bg-orange-50/50 hover:bg-orange-50";
                }
                return <tr {...props} className={`${bgClass} border-b border-gray-100 last:border-0`} />;
              },
              TableBody: React.forwardRef((props, ref) => (
                <tbody {...props} ref={ref} className="divide-y divide-gray-200" />
              )),
            }}
            fixedHeaderContent={() => (
              <tr>
                <th className="px-6 py-4 bg-gray-50">Producto</th>
                <th className="px-6 py-4 bg-gray-50 text-center">Stock</th>
                <th className="px-6 py-4 bg-gray-50 text-right">Precio Venta</th>
                <th className="px-6 py-4 bg-gray-50 text-center">Código de Barras</th>
                <th className="px-6 py-4 bg-gray-50 text-center">Acciones</th>
              </tr>
            )}
            itemContent={(_, product) => (
              <>
                <td className="px-6 py-4">
                  <div className="flex items-center gap-3">
                    <div className="h-10 w-10 bg-gray-100 rounded overflow-hidden">
                      {product.image ? (
                        <img loading="lazy" src={product.image} alt={product.name} className="w-full h-full object-cover" />
                      ) : (
                        <Package className="w-full h-full p-2 text-gray-400" />
                      )}
                    </div>
                    <div>
                      <div className="font-medium text-gray-900">{product.name}</div>
                      <div className="text-xs text-gray-500 flex items-center gap-1 flex-wrap mt-1">
                        {product.brand && <span className="bg-gray-100 px-1.5 py-0.5 rounded text-gray-600">{product.brand}</span>}
                        {(product as any).categoryType && <span className="bg-gray-100 px-1.5 py-0.5 rounded text-gray-600">{(product as any).categoryType}</span>}
                        {product.capacity && <span className="bg-gray-100 px-1.5 py-0.5 rounded text-gray-600 font-medium">{product.capacity}</span>}
                        {product.gender && <span className="bg-teal-50 text-teal-700 px-1.5 py-0.5 rounded">{product.gender}</span>}
                      </div>
                      <InlineDecantsControl
                        product={product}
                        isAdmin={isAdmin}
                        onUpdate={handleInlineDecantUpdate}
                      />
                    </div>
                  </div>
                </td>
                <td className="px-6 py-4 text-center">
                  <span className={`inline-flex items-center justify-center min-w-[3rem] px-2.5 py-1 rounded-full text-xs font-bold shadow-sm border ${product.units === 0 ? 'bg-red-100 text-red-700 border-red-200' : (product.units > 0 && product.units <= 2) ? 'bg-orange-100 text-orange-700 border-orange-200' : 'bg-white text-slate-700 border-slate-200'}`}>
                    {product.units}
                  </span>
                  {isAdmin && product.categoryType === 'Perfumes' && (
                    <div className="text-[11px] text-gray-500 mt-1 whitespace-nowrap">
                      Sellados: {sealedBottles(product)}
                    </div>
                  )}
                </td>
                <td className="px-6 py-4 text-right text-emerald-600 font-medium">
                  Bs. {(product.sellingPrice || 0).toFixed(2)}
                </td>
                <td className="px-6 py-4 text-center">
                  <div className="flex justify-center items-center">
                  {product.barcode ? (
                    <Barcode
                      value={product.barcode}
                      width={1}
                      height={30}
                      fontSize={12}
                      margin={0}
                      displayValue={true}
                      background="transparent"
                    />
                  ) : (
                    <span className="text-gray-400">—</span>
                  )}
                  </div>
                </td>
                <td className="px-6 py-4 text-center">
                  <div className="flex items-center justify-center gap-2">
                    {isAdmin && (
                      <button
                        onClick={() => handleToggleVisibility(product)}
                        className={`inline-flex items-center p-1.5 rounded-md transition-colors ${
                          product.hidden
                            ? 'text-amber-600 bg-amber-50 hover:bg-amber-100'
                            : 'text-gray-500 hover:bg-gray-100'
                        }`}
                        title={product.hidden ? 'Oculto en catálogo (clic para mostrar)' : 'Visible en catálogo (clic para ocultar)'}
                      >
                        {product.hidden ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    )}

                    {isAdmin && (
                      <button
                        onClick={() => handleOpenAdjust(product)}
                        className="inline-flex items-center p-1.5 text-blue-600 hover:bg-blue-50 rounded-md transition-colors"
                        title="Ajustar Stock (Kárdex)"
                      >
                        <Box className="w-4 h-4" />
                      </button>
                    )}

                    <button
                      onClick={() => handleOpenEdit(product)}
                      className="inline-flex items-center p-1.5 text-teal-600 hover:bg-teal-50 rounded-md transition-colors"
                      title="Editar Producto"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>

                    {isAdmin && (
                      <button
                        onClick={() => handleDeleteItem(product.id)}
                        className="inline-flex items-center p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-600 rounded-md transition-colors"
                        title="Eliminar por error"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </td>
              </>
            )}
          />
        )}
      </div>

      {/* Mobile Grid View */}
      <div className="md:hidden">
        {filteredProducts.length === 0 ? (
          <div className="bg-white p-8 rounded-xl shadow-sm border border-gray-100 text-center text-gray-500">
            No se encontraron productos en el inventario.
          </div>
        ) : (
          <Virtuoso
            useWindowScroll
            data={filteredProducts}
            computeItemKey={(index, product) => product.id}
            itemContent={(_, product) => {
              let bgClass = "bg-white";
              if (product.units === 0) bgClass = "bg-red-50";
              else if (product.units > 0 && product.units <= 2) bgClass = "bg-orange-50/50";

              return (
              <div className={`${bgClass} p-4 rounded-xl shadow-sm border border-gray-100 flex flex-col gap-3 mb-4`}>
                <div className="flex gap-3">
                  <div className="h-16 w-16 shrink-0 bg-gray-50 rounded-lg overflow-hidden flex items-center justify-center border border-gray-100">
                    {product.image ? (
                      <img loading="lazy" src={product.image} alt={product.name} className="w-full h-full object-cover" />
                    ) : (
                      <Package className="w-8 h-8 text-gray-300" />
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex justify-between items-start gap-2">
                      <h3 className="font-medium text-gray-900 text-sm leading-tight line-clamp-2">{product.name}</h3>
                      <div className="flex flex-col items-end shrink-0">
                        <span className={`shrink-0 px-2 py-0.5 rounded-full text-xs font-semibold ${product.units === 0 ? 'bg-red-100 text-red-700 border-red-200' : (product.units > 0 && product.units <= 2) ? 'bg-orange-100 text-orange-700 border-orange-200' : 'bg-slate-50 text-slate-600 border border-slate-200'}`}>
                          {product.units} ud.
                        </span>
                        {isAdmin && product.categoryType === 'Perfumes' && (
                          <span className="text-[11px] text-gray-500 mt-0.5 whitespace-nowrap">
                            Sellados: {sealedBottles(product)}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                      {product.category && <span className="bg-gray-100 px-1.5 py-0.5 rounded text-[10px] text-gray-600">{product.category}</span>}
                      {product.capacity && <span className="bg-gray-100 px-1.5 py-0.5 rounded text-[10px] text-gray-600 font-medium">{product.capacity}</span>}
                      {product.gender && <span className="bg-teal-50 text-teal-700 px-1.5 py-0.5 rounded border border-teal-100 text-[10px]">{product.gender}</span>}
                    </div>

                    <InlineDecantsControl
                      product={product}
                      isAdmin={isAdmin}
                      onUpdate={handleInlineDecantUpdate}
                    />

                    <div className="mt-2 flex items-center justify-between">
                      <div className="text-sm font-bold text-slate-800">
                        Bs. {(product.sellingPrice || 0).toFixed(2)}
                      </div>
                      {product.barcode && (
                        <div className="flex items-center gap-1 text-xs text-gray-500 bg-gray-50 px-2 py-1 rounded">
                          <BarcodeIcon className="w-3.5 h-3.5" />
                          <span>{product.barcode}</span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 pt-2 border-t border-gray-50">
                  {isAdmin && (
                    <button
                      onClick={() => handleToggleVisibility(product)}
                      className={`flex items-center justify-center min-w-[44px] min-h-[44px] rounded-lg transition-colors ${
                        product.hidden
                          ? 'bg-amber-50 text-amber-600 hover:bg-amber-100'
                          : 'bg-gray-50 text-gray-500 hover:bg-gray-100'
                      }`}
                      title={product.hidden ? 'Oculto en catálogo (clic para mostrar)' : 'Ocultar del catálogo'}
                    >
                      {product.hidden ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  )}

                  {isAdmin && (
                    <button
                      onClick={() => handleOpenAdjust(product)}
                      className="flex-1 flex items-center justify-center gap-1.5 min-h-[44px] bg-blue-50 text-blue-600 hover:bg-blue-100 rounded-lg text-sm font-medium transition-colors"
                    >
                      <Box className="w-4 h-4" /> Ajustar
                    </button>
                  )}

                  <button
                    onClick={() => handleOpenEdit(product)}
                    className="flex-1 flex items-center justify-center gap-1.5 min-h-[44px] bg-teal-50 text-teal-600 hover:bg-teal-100 rounded-lg text-sm font-medium transition-colors"
                  >
                    <Edit3 className="w-4 h-4" /> Editar
                  </button>

                  {isAdmin && (
                    <button
                      onClick={() => handleDeleteItem(product.id)}
                      className="flex items-center justify-center min-w-[44px] min-h-[44px] bg-red-50 text-red-500 hover:bg-red-100 hover:text-red-600 rounded-lg transition-colors"
                      title="Eliminar"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            )}}
          />
        )}
      </div>

      <BulkDecantsModal
        isOpen={isBulkDecantsOpen}
        onClose={() => setIsBulkDecantsOpen(false)}
        products={allProducts}
        onMigrateAll={handleMigrateAllPerfumes}
        onBulkToggleSize={handleBulkToggleSize}
      />
      {/* Adjust Stock Modal */}
      {isAdjustModalOpen && selectedAdjustItem && (() => {
        const currentStockForSelected =
          adjustVariationType === '5ml'
            ? (selectedAdjustItem.decants5ml || 0)
            : adjustVariationType === '10ml'
            ? (selectedAdjustItem.decants10ml || 0)
            : adjustVariationType === '30ml'
            ? (selectedAdjustItem.decants30ml || 0)
            : selectedAdjustItem.units;

        const enabledDecantOptions =
          selectedAdjustItem.categoryType === 'Perfumes' && selectedAdjustItem.hasDecants
            ? DECANT_SIZES.filter((size) => isDecantSizeEnabled(selectedAdjustItem, size))
            : [];

        return (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50 backdrop-blur-sm">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md overflow-hidden">
            <div className="px-6 py-4 border-b border-gray-200 flex justify-between items-center bg-blue-50">
              <h2 className="text-xl font-semibold text-blue-900 flex items-center gap-2">
                <Box className="w-5 h-5" />
                Ajustar Stock (Kárdex)
              </h2>
              <button onClick={() => setIsAdjustModalOpen(false)} className="text-gray-400 hover:text-gray-600">
                &times;
              </button>
            </div>

            <form onSubmit={handleAdjustSubmit} className="p-6 space-y-4">
              <div className="bg-gray-50 p-3 rounded-md mb-4">
                <p className="font-medium text-gray-900">{selectedAdjustItem.name}</p>
                <div className="text-sm text-gray-500 mt-1 flex justify-between">
                  <span>Stock Actual ({adjustVariationType === 'sealed' ? 'Sellado' : `Decant ${adjustVariationType}`}):</span>
                  <span className="font-bold text-gray-900">{currentStockForSelected} unid.</span>
                </div>
              </div>

              {enabledDecantOptions.length > 0 && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Presentación a Ajustar
                  </label>
                  <select
                    value={adjustVariationType}
                    onChange={(e) => setAdjustVariationType(e.target.value as 'sealed' | '5ml' | '10ml' | '30ml')}
                    className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-blue-500 focus:border-blue-500 bg-white"
                  >
                    <option value="sealed">Frasco sellado ({selectedAdjustItem.units} unid.)</option>
                    {enabledDecantOptions.map((size) => {
                      const stock = size === '5ml' ? (selectedAdjustItem.decants5ml || 0) : size === '10ml' ? (selectedAdjustItem.decants10ml || 0) : (selectedAdjustItem.decants30ml || 0);
                      return (
                        <option key={size} value={size}>
                          Decant {size} ({stock} unid.)
                        </option>
                      );
                    })}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Cantidad a Ajustar (+ o -)
                </label>
                <input
                  type="text"
                  required
                  value={adjustQuantity}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === '' || val === '-') {
                      setAdjustQuantity(val as any);
                    } else if (!isNaN(Number(val))) {
                      setAdjustQuantity(Number(val));
                    }
                  }}
                  placeholder="Ej: 5 para Entrada, -2 para Salida"
                  className="w-full px-4 py-2 border border-gray-300 rounded-md focus:ring-blue-500 focus:border-blue-500"
                />
                <p className="text-xs text-gray-500 mt-1">Usa números positivos para entradas y negativos para salidas/mermas.</p>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Fecha Obligatoria</label>
                <input
                  type="date"
                  required
                  value={adjustDate}
                  onChange={(e) => setAdjustDate(e.target.value)}
                  className="w-full px-4 py-2 border border-gray-300 rounded-md focus:ring-blue-500 focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  {Number(adjustQuantity) < 0
                    ? `Motivo (Obligatorio, mín. ${MIN_ADJUST_DECREASE_REASON_LENGTH} caracteres)`
                    : 'Motivo (Opcional)'}
                </label>
                <input
                  type="text"
                  required={Number(adjustQuantity) < 0}
                  value={adjustReason}
                  onChange={(e) => setAdjustReason(e.target.value)}
                  placeholder="Ej: Llegada de proveedor, Producto dañado..."
                  className="w-full px-4 py-2 border border-gray-300 rounded-md focus:ring-blue-500 focus:border-blue-500"
                />
                {Number(adjustQuantity) < 0 && (
                  <p className="text-xs text-gray-500 mt-1">
                    {adjustReason.trim().length}/{MIN_ADJUST_DECREASE_REASON_LENGTH} caracteres mínimos
                  </p>
                )}
              </div>

              <div className="pt-4 flex gap-3 justify-end">
                <button
                  type="button"
                  onClick={() => setIsAdjustModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-md hover:bg-gray-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={
                    !adjustQuantity ||
                    currentStockForSelected + Number(adjustQuantity) < 0 ||
                    (Number(adjustQuantity) < 0 &&
                      adjustReason.trim().length < MIN_ADJUST_DECREASE_REASON_LENGTH)
                  }
                  className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 disabled:bg-blue-300"
                >
                  Confirmar Ajuste
                </button>
              </div>
            </form>
          </div>
        </div>
        );
      })()}

      {/* Edit Product Modal */}
      {isEditModalOpen && editItem && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center md:p-4 z-50 backdrop-blur-sm overflow-y-auto">
          <div className="w-full h-full md:h-auto md:max-w-4xl md:my-8">
            <ProductForm
              editingProduct={editItem as any}
              onAdd={handleUpdateProduct}
              onCancelEdit={() => setIsEditModalOpen(false)}
            />
          </div>
        </div>
      )}

    </div>
  );
};

export default Inventory;
