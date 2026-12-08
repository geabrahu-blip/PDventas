import React, { useMemo, useState } from 'react';
import { InventoryItem } from '../../types';
import { DecantSize, getDecantConfig } from '../../utils/decants';
import { Droplet, X, RefreshCw, CheckCircle2, Ban, Loader2, Sparkles } from 'lucide-react';

interface BulkDecantsModalProps {
  isOpen: boolean;
  onClose: () => void;
  products: InventoryItem[];
  onMigrateAll: () => Promise<void>;
  onBulkToggleSize: (size: DecantSize, enabled: boolean) => Promise<void>;
}

type PendingAction =
  | { type: 'migrate' }
  | { type: 'bulk'; size: DecantSize; enabled: boolean }
  | null;

export default function BulkDecantsModal({
  isOpen,
  onClose,
  products,
  onMigrateAll,
  onBulkToggleSize,
}: BulkDecantsModalProps) {
  const [isProcessing, setIsProcessing] = useState(false);
  const [pendingAction, setPendingAction] = useState<PendingAction>(null);

  const stats = useMemo(() => {
    const perfumes = products.filter(p => p.categoryType === 'Perfumes');
    let activeDecants = 0;
    let pendingMigration = 0;
    let count5ml = 0;
    let count10ml = 0;
    let count30ml = 0;

    for (const p of perfumes) {
      const cfg = getDecantConfig(p);
      if (cfg.needsMigration) pendingMigration++;
      if (cfg.hasAny) {
        activeDecants++;
        if (cfg.enabled5ml) count5ml++;
        if (cfg.enabled10ml) count10ml++;
        if (cfg.enabled30ml) count30ml++;
      }
    }

    return {
      totalPerfumes: perfumes.length,
      activeDecants,
      pendingMigration,
      count5ml,
      count10ml,
      count30ml,
    };
  }, [products]);

  if (!isOpen) return null;

  const executePendingAction = async () => {
    if (!pendingAction) return;
    setIsProcessing(true);
    try {
      if (pendingAction.type === 'migrate') {
        await onMigrateAll();
      } else {
        await onBulkToggleSize(pendingAction.size, pendingAction.enabled);
      }
      setPendingAction(null);
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50 backdrop-blur-sm overflow-y-auto">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-2xl overflow-hidden my-8">
        <div className="px-6 py-4 border-b border-gray-200 flex justify-between items-center bg-purple-50">
          <h2 className="text-lg font-bold text-purple-950 flex items-center gap-2">
            <Droplet className="w-5 h-5 text-purple-600" />
            Gestión Global de Decants (Perfumes)
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={isProcessing}
            className="p-1.5 text-gray-400 hover:text-gray-600 hover:bg-white/70 rounded-full transition-colors disabled:opacity-50"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-6">
          {/* Summary KPIs */}
          <div className="grid grid-cols-3 gap-3">
            <div className="bg-gray-50 border border-gray-200 rounded-xl p-3 text-center">
              <div className="text-2xl font-bold text-gray-900">{stats.totalPerfumes}</div>
              <div className="text-xs text-gray-500 mt-0.5">Total Perfumes</div>
            </div>
            <div className="bg-purple-50 border border-purple-200 rounded-xl p-3 text-center">
              <div className="text-2xl font-bold text-purple-700">{stats.activeDecants}</div>
              <div className="text-xs text-purple-700 mt-0.5">Con Decants Activos</div>
            </div>
            <div className={`border rounded-xl p-3 text-center ${stats.pendingMigration > 0 ? 'bg-amber-50 border-amber-200' : 'bg-emerald-50 border-emerald-200'}`}>
              <div className={`text-2xl font-bold ${stats.pendingMigration > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                {stats.pendingMigration}
              </div>
              <div className={`text-xs mt-0.5 ${stats.pendingMigration > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                Pendientes de Migrar
              </div>
            </div>
          </div>

          {/* 1. Global Migration to 5ml/10ml/30ml Structure */}
          <div className="border border-amber-200 bg-amber-50/50 rounded-xl p-4 space-y-3">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="font-semibold text-gray-900 flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-amber-600" />
                  1. Migración Global de Registros en Firestore
                </h3>
                <p className="text-xs text-gray-600 mt-1">
                  Actualiza en lote todos los perfumes existentes hacia los campos independientes <strong>5ml</strong>, <strong>10ml</strong> y <strong>30ml</strong>.
                  Conserva <strong>5ml activo</strong> en los que ya tenían decants habilitados, mantiene <strong>10ml y 30ml</strong> listos (con precio base calculado si faltara) y no borra ningún dato previo.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={isProcessing || stats.totalPerfumes === 0}
              onClick={() => setPendingAction({ type: 'migrate' })}
              className="w-full sm:w-auto px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white text-sm font-medium rounded-lg transition-colors flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <RefreshCw className={`w-4 h-4 ${isProcessing ? 'animate-spin' : ''}`} />
              Actualizar Todos los Perfumes ({stats.totalPerfumes})
            </button>
          </div>

          {/* 2. Bulk Enable/Disable per Size for Active Decant Perfumes */}
          <div className="border border-purple-200 bg-purple-50/30 rounded-xl p-4 space-y-4">
            <div>
              <h3 className="font-semibold text-gray-900">
                2. Habilitar / Deshabilitar Masivamente (Perfumes con Decants Activos)
              </h3>
              <p className="text-xs text-gray-600 mt-1">
                Aplica cambios en lote sobre los <strong>{stats.activeDecants}</strong> perfumes que actualmente tienen al menos un decant activo.
              </p>
            </div>

            <div className="space-y-3">
              {([
                { size: '5ml' as DecantSize, count: stats.count5ml },
                { size: '10ml' as DecantSize, count: stats.count10ml },
                { size: '30ml' as DecantSize, count: stats.count30ml },
              ]).map(({ size, count }) => (
                <div
                  key={size}
                  className="bg-white border border-gray-200 rounded-lg p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div>
                    <div className="font-semibold text-gray-900 flex items-center gap-2">
                      <span>Tamaño {size}</span>
                      <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-purple-100 text-purple-700">
                        {count} / {stats.activeDecants} activos
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={isProcessing || stats.activeDecants === 0}
                      onClick={() => setPendingAction({ type: 'bulk', size, enabled: true })}
                      className="flex-1 sm:flex-none px-3 py-1.5 bg-purple-600 hover:bg-purple-700 text-white text-xs font-semibold rounded-lg transition-colors flex items-center justify-center gap-1.5 disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Habilitar {size}
                    </button>
                    <button
                      type="button"
                      disabled={isProcessing || stats.activeDecants === 0}
                      onClick={() => setPendingAction({ type: 'bulk', size, enabled: false })}
                      className="flex-1 sm:flex-none px-3 py-1.5 bg-gray-100 hover:bg-red-50 text-gray-700 hover:text-red-700 border border-gray-300 hover:border-red-200 text-xs font-semibold rounded-lg transition-colors flex items-center justify-center gap-1.5 disabled:opacity-50"
                    >
                      <Ban className="w-3.5 h-3.5" />
                      Deshabilitar {size}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Inline Confirmation Banner */}
          {pendingAction && (
            <div className="border-2 border-purple-500 bg-purple-50 rounded-xl p-4 space-y-3">
              <p className="text-sm font-medium text-purple-950">
                {pendingAction.type === 'migrate'
                  ? `¿Confirmas migrar en lote los ${stats.totalPerfumes} perfumes existentes en Firestore a la nueva estructura 5ml / 10ml / 30ml?`
                  : `¿Confirmas ${pendingAction.enabled ? 'HABILITAR' : 'DESHABILITAR'} el tamaño ${pendingAction.size} en los ${stats.activeDecants} perfumes con decants activos?`}
              </p>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={isProcessing}
                  onClick={() => setPendingAction(null)}
                  className="px-3 py-1.5 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={isProcessing}
                  onClick={executePendingAction}
                  className="px-4 py-1.5 text-sm font-semibold text-white bg-purple-600 hover:bg-purple-700 rounded-lg flex items-center gap-2 disabled:opacity-50"
                >
                  {isProcessing && <Loader2 className="w-4 h-4 animate-spin" />}
                  {isProcessing ? 'Procesando lote...' : 'Confirmar Operación'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
