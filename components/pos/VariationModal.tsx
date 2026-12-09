import { InventoryItem } from '../../types';
import { X, ShoppingBag, Droplet } from 'lucide-react';
import { getEnabledDecants } from '../../utils/pricing';

interface VariationModalProps {
  product: InventoryItem;
  isOpen: boolean;
  onClose: () => void;
  onAddToCart: (
    product: InventoryItem,
    variationType: 'sealed' | '5ml' | '10ml' | '30ml',
    variationPrice: number
  ) => void;
}

export default function VariationModal({ product, isOpen, onClose, onAddToCart }: VariationModalProps) {
  if (!isOpen) return null;

  const handleSelect = (type: 'sealed' | '5ml' | '10ml' | '30ml', price: number) => {
    onAddToCart(product, type, price);
  };

  const enabledDecants = getEnabledDecants(product).filter((d) => d.price > 0);

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
      <div className="bg-white rounded-2xl w-full max-w-md overflow-hidden flex flex-col max-h-[90vh]">
        <div className="p-4 border-b border-gray-100 flex justify-between items-center bg-gray-50 shrink-0">
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-bold text-gray-900 line-clamp-1">{product.name}</h2>
          </div>
          <button onClick={onClose} className="p-2 text-gray-400 hover:text-gray-600 rounded-full">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 flex-1 overflow-y-auto space-y-4">
          <p className="text-sm text-gray-600 mb-2">Selecciona qué variante deseas vender:</p>

          {/* Sell Sealed Bottle */}
          <button
            onClick={() => handleSelect('sealed', product.sellingPrice)}
            disabled={product.units < 1}
            className={`w-full flex items-center justify-between p-4 rounded-xl border ${product.units > 0 ? 'border-teal-200 bg-teal-50 hover:bg-teal-100' : 'border-gray-200 bg-gray-50 opacity-50 cursor-not-allowed'}`}
          >
            <div className="flex items-center gap-3">
              <div className={`p-2 rounded-lg ${product.units > 0 ? 'bg-teal-100 text-teal-600' : 'bg-gray-200 text-gray-500'}`}>
                <ShoppingBag className="w-5 h-5" />
              </div>
              <div className="text-left">
                <span className="block font-bold text-gray-900">Frasco Sellado Completo</span>
                <span className="text-xs text-gray-500">Stock: {product.units} unidades</span>
              </div>
            </div>
            <div className="font-bold text-teal-700">Bs. {product.sellingPrice}</div>
          </button>

          {/* Sell Decants */}
          {enabledDecants.length > 0 && (
            <div className="space-y-2 mt-4 pt-4 border-t border-gray-100">
              <h3 className="font-medium text-gray-800 flex items-center gap-2">
                <Droplet className="w-4 h-4 text-purple-500" /> Venta de Decants
              </h3>

              {enabledDecants.map(({ size, stock, price }) => {
                const outOfStock = stock < 1;

                return (
                  <button
                    key={size}
                    onClick={() => handleSelect(size, price)}
                    disabled={outOfStock}
                    className={`w-full flex items-center justify-between p-3 rounded-xl border ${!outOfStock ? 'border-purple-200 bg-purple-50 hover:bg-purple-100' : 'border-gray-200 bg-gray-50 opacity-50 cursor-not-allowed'}`}
                  >
                    <div className="text-left pl-2">
                      <span className="block font-bold text-gray-900">Decant {size}</span>
                      <span className="text-xs text-gray-500">Stock: {stock} listos</span>
                    </div>
                    <div className="font-bold text-purple-700">Bs. {price}</div>
                  </button>
                );
              })}
            </div>
          )}

        </div>
      </div>
    </div>
  );
}