import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { VirtuosoGrid } from 'react-virtuoso';
import { useToast } from '../context/ToastContext';
import { useAuth } from '../context/AuthContext';
import { useInventory } from '../context/InventoryContext';
import { processPOSSale, createPendingQRSale, cancelPendingQRSale } from '../services/db';
import { db } from '../services/firebase';
import { doc, onSnapshot } from 'firebase/firestore';
import { InventoryItem } from '../types';
import { Search, ShoppingCart, Plus, Minus, CreditCard, Banknote, Sparkles, Trash2, Loader2, QrCode, XCircle, CheckCircle2 } from 'lucide-react';
import { printReceipt } from '../utils/printReceipt';
import { ProductCard } from '../components/ProductCard';
import VariationModal from '../components/pos/VariationModal';
import { hasAnyEnabledDecant } from '../utils/pricing';
import { calculateDiscountPercent, roundCurrency } from '../utils/discounts';
import { ENABLE_OPENED_SALE, ENABLE_QR_AUTO } from '../utils/featureFlags';

interface CartItem {
  product: InventoryItem;
  quantity: number;
}

const POS = () => {
  const { inventory: products, isLoading, updateMultipleLocalInventoryItems } = useInventory();

  const { showToast } = useToast();
  const { user } = useAuth();

  const [inputValue, setInputValue] = useState('');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [clientName, setClientName] = useState('');

  const [paymentMethod, setPaymentMethod] = useState<'Cash' | 'QR' | 'Mixto' | 'QR_AUTO'>('Cash');
  const [mixedAmountQR, setMixedAmountQR] = useState<number | ''>('');

  const [variationModalOpen, setVariationModalOpen] = useState(false);
  const [selectedVariationProduct, setSelectedVariationProduct] = useState<InventoryItem | null>(null);
  const [mixedAmountCash, setMixedAmountCash] = useState<number | ''>('');
  const [globalDiscount, setGlobalDiscount] = useState<number | ''>('');
  const [discountReason, setDiscountReason] = useState('');
  const [discountWarning, setDiscountWarning] = useState<string | null>(null);
  const [amountReceived, setAmountReceived] = useState<number | ''>('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [activeTab, setActiveTab] = useState<'catalog' | 'cart'>('catalog');

  // Beta QR Modal State
  const [pendingSaleId, setPendingSaleId] = useState<string | null>(null);
  const [timeLeft, setTimeLeft] = useState<number>(300); // 5 minutes
  const isProcessingRef = React.useRef(false); // Ref to avoid stale closure double triggers

  useEffect(() => {
    let timer: NodeJS.Timeout;
    let unsubscribe: () => void;

    if (pendingSaleId) {
      isProcessingRef.current = false;
      // Start countdown
      setTimeLeft(300);
      timer = setInterval(() => {
        setTimeLeft((prev) => {
          if (prev <= 1) {
            clearInterval(timer);
            return 0;
          }
          return prev - 1;
        });
      }, 1000);

      // Listen to Firestore doc
      unsubscribe = onSnapshot(doc(db, 'sales', pendingSaleId), async (docSnap) => {
        if (docSnap.exists() && docSnap.data().status === 'PAID') {
          // Webhook successfully marked it as paid!
          if (isProcessingRef.current) return;
          clearInterval(timer);
          await finalizePendingSale(pendingSaleId, false);
        }
      });
    }

    return () => {
      if (timer) clearInterval(timer);
      if (unsubscribe) unsubscribe();
    };
  }, [pendingSaleId]);

  const formatTime = (seconds: number) => {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  const finalizePendingSale = async (saleId: string, isManual: boolean) => {
    if (isProcessingRef.current) return; // Prevent double trigger correctly via ref
    isProcessingRef.current = true;
    setIsProcessing(true);
    try {
      const saleItems = cart.map(item => {
        const saleItem: any = {
          productId: (item.product as any).originalProductId || item.product.id,
          name: item.product.name,
          quantity: item.quantity,
          price: item.product.sellingPrice,
          subtotal: item.product.sellingPrice * item.quantity
        };
        if ((item.product as any).variationType) {
          saleItem.variationType = (item.product as any).variationType;
        }
        if (item.product.categoryType) {
          saleItem.categoryType = item.product.categoryType;
        }
        return saleItem;
      });

      await processPOSSale(
        clientName.trim(),
        saleItems,
        subtotal,
        total,
        discountAmount,
        'QR_AUTO',
        user?.id,
        user?.name,
        undefined,
        undefined,
        saleId,
        isManual,
        discountReason.trim() || undefined
      );

      // Descontar inventario localmente para UI instantánea
      const modificationsMap: Record<string, InventoryItem> = {};

      cart.forEach(item => {
        const productData = item.product as any;
        const vt = productData.variationType;

        if (vt && vt !== 'sealed') {
          // It's a decant variation. We must update the ORIGINAL product.
          const origId = productData.originalProductId;
          // Use the accumulated modifications if it exists, otherwise find original
          const baseProd = modificationsMap[origId] || products.find(p => p.id === origId);
          if (baseProd) {
            modificationsMap[origId] = {
              ...baseProd,
              decants5ml: vt === '5ml' ? Math.max(0, (baseProd.decants5ml || 0) - item.quantity) : baseProd.decants5ml,
              decants10ml: vt === '10ml' ? Math.max(0, (baseProd.decants10ml || 0) - item.quantity) : baseProd.decants10ml,
              decants30ml: vt === '30ml' ? Math.max(0, (baseProd.decants30ml || 0) - item.quantity) : baseProd.decants30ml,
            };
          }
        } else {
          // Normal sealed product (or perfume sealed variation)
          const id = productData.originalProductId || item.product.id;
          const baseProd = modificationsMap[id] || products.find(p => p.id === id) || item.product;
          modificationsMap[id] = {
            ...baseProd,
            units: Math.max(0, baseProd.units - item.quantity)
          };
        }
      });

      updateMultipleLocalInventoryItems(Object.values(modificationsMap));

      showToast(isManual ? 'Pago confirmado manualmente' : 'Pago confirmado por webhook', 'success');

      printReceipt({
        items: cart.map(item => ({
          name: item.product.name,
          quantity: item.quantity,
          price: item.product.sellingPrice
        })),
        subtotal,
        discount: Number(globalDiscount) || 0,
        total,
        date: new Date(),
        paymentMethod: 'QR',
      });

      // Reset
      setPendingSaleId(null);
      setCart([]);
      setClientName('');
      setGlobalDiscount('');
      setDiscountReason('');
      setDiscountWarning(null);
      setAmountReceived('');
      setPaymentMethod('Cash');
      setInputValue('');
    } catch (error) {
       console.error("Error finalizing pending sale:", error);
       showToast(error instanceof Error ? error.message : 'Error al finalizar la venta pendiente', 'error');
    } finally {
       setIsProcessing(false);
    }
  };

  const hasAvailableStock = useCallback((p: InventoryItem) => {
    if (p.inventoryStatus === 'pending_count') return false;
    if (p.units > 0) return true;
    if (p.categoryType === 'Perfumes') {
      return (
        (p.decants5ml || 0) > 0 ||
        (p.decants10ml || 0) > 0 ||
        (p.decants30ml || 0) > 0 ||
        (ENABLE_OPENED_SALE && (p.openedBottleMl || 0) > 0)
      );
    }
    return false;
  }, []);

  // Filter products for the catalog
  const filteredProducts = useMemo(() => {
    let filtered = products.filter(hasAvailableStock);

    if (inputValue.trim() !== '') {
      const searchTerm = inputValue.toLowerCase().trim();
      filtered = filtered.filter(p =>
        p.name.toLowerCase().includes(searchTerm) ||
        (p.brand && p.brand.toLowerCase().includes(searchTerm)) ||
        (p.barcode && p.barcode.toLowerCase().includes(searchTerm))
      );
    }

    return filtered;
  }, [products, inputValue, hasAvailableStock]);

  // Derived calculations
  const totalItems = useMemo(() => {
    return cart.reduce((sum, item) => sum + item.quantity, 0);
  }, [cart]);

  const subtotal = useMemo(() => {
    return cart.reduce((sum, item) => sum + (item.product.sellingPrice * item.quantity), 0);
  }, [cart]);

  const discountAmount = useMemo(() => {
    const raw = Number(globalDiscount) || 0;
    return Math.min(Math.max(0, roundCurrency(raw)), roundCurrency(subtotal));
  }, [globalDiscount, subtotal]);

  const discountPercent = useMemo(() => {
    return calculateDiscountPercent(subtotal, discountAmount) ?? 0;
  }, [subtotal, discountAmount]);

  const total = useMemo(() => {
    return Math.max(0, roundCurrency(subtotal - discountAmount));
  }, [subtotal, discountAmount]);

  const cashDue = useMemo(() => {
    if (paymentMethod === 'Cash') return total;
    if (paymentMethod === 'Mixto') return Number(mixedAmountCash) || 0;
    return 0;
  }, [paymentMethod, total, mixedAmountCash]);

  // Cart operations
  const addToCart = useCallback((product: InventoryItem) => {
    if (product.inventoryStatus === 'pending_count') {
      showToast('Este producto está pendiente de conteo físico y aún no puede venderse', 'error');
      return;
    }
    if (product.categoryType === 'Perfumes' && hasAnyEnabledDecant(product)) {
      setSelectedVariationProduct(product);
      setVariationModalOpen(true);
      return;
    }

    setCart(prevCart => {
      const existing = prevCart.find(item => item.product.id === product.id);
      if (existing) {
        if (existing.quantity >= product.units) {
          showToast('No hay suficiente stock disponible', 'error');
          return prevCart;
        }
        showToast('Producto sumado al carrito', 'success');
        return prevCart.map(item =>
          item.product.id === product.id
            ? { ...item, quantity: item.quantity + 1 }
            : item
        );
      }
      showToast('Producto agregado al carrito', 'success');
      return [...prevCart, { product, quantity: 1 }];
    });
  }, [showToast]);

  const handleVariationAddToCart = useCallback((product: InventoryItem, variationType: 'sealed' | '5ml' | '10ml' | '30ml', variationPrice: number) => {
    setVariationModalOpen(false);
    setSelectedVariationProduct(null);

    if (product.inventoryStatus === 'pending_count') {
      showToast('Este producto está pendiente de conteo físico y aún no puede venderse', 'error');
      return;
    }

    // Create a unique variant product so it doesn't mix with sealed units in the cart
    const variantId = `${product.id}_${variationType}`;
    let variantName = product.name;
    let unitsAvailable = 0;

    if (variationType === 'sealed') {
      variantName = `${product.name} (Sellado)`;
      unitsAvailable = product.units;
    } else {
      variantName = `${product.name} (Decant ${variationType})`;
      if (variationType === '5ml') unitsAvailable = product.decants5ml || 0;
      if (variationType === '10ml') unitsAvailable = product.decants10ml || 0;
      if (variationType === '30ml') unitsAvailable = product.decants30ml || 0;
    }

    const variantProduct = { ...product, id: variantId, originalProductId: product.id, variationType, name: variantName, sellingPrice: variationPrice, units: unitsAvailable };

    setCart(prevCart => {
      const existing = prevCart.find(item => item.product.id === variantProduct.id);
      if (existing) {
        if (existing.quantity >= variantProduct.units) {
          showToast('No hay suficiente stock disponible para esta variación', 'error');
          return prevCart;
        }
        showToast('Producto sumado al carrito', 'success');
        return prevCart.map(item =>
          item.product.id === variantProduct.id
            ? { ...item, quantity: item.quantity + 1 }
            : item
        );
      }
      showToast('Producto agregado al carrito', 'success');
      return [...prevCart, { product: variantProduct as InventoryItem, quantity: 1 }];
    });
  }, [showToast]);

  const updateQuantity = useCallback((productId: string, delta: number) => {
    setCart(prevCart => {
      return prevCart.map(item => {
        if (item.product.id === productId) {
          const newQuantity = item.quantity + delta;
          if (newQuantity > 0 && newQuantity <= item.product.units) {
            return { ...item, quantity: newQuantity };
          }
          if (newQuantity > item.product.units) {
             showToast('Límite de stock alcanzado', 'error');
          }
        }
        return item;
      }).filter(item => item.quantity > 0);
    });
  }, [showToast]);

  const removeFromCart = useCallback((productId: string) => {
    setCart(prevCart => prevCart.filter(item => item.product.id !== productId));
  }, []);

  const handleProcessSale = async (shouldPrint: boolean = true) => {
    if (cart.length === 0) {
      showToast('El carrito está vacío', 'error');
      return;
    }

    const rawDiscount = Number(globalDiscount) || 0;
    if (rawDiscount < 0) {
      showToast('El descuento global no puede ser negativo', 'error');
      return;
    }
    if (rawDiscount > subtotal) {
      showToast(`El descuento no puede superar el subtotal (Bs. ${subtotal.toFixed(2)})`, 'error');
      return;
    }
    const discountVal = roundCurrency(rawDiscount);

    if (paymentMethod === 'Mixto') {
      const qrAmt = Number(mixedAmountQR) || 0;
      const cashAmt = Number(mixedAmountCash) || 0;
      if (qrAmt + cashAmt !== total) {
        showToast('La suma de los montos debe ser igual al total a pagar', 'error');
        return;
      }
    }

    setIsProcessing(true);
    try {
      const saleItems = cart.map(item => {
        const saleItem: any = {
          productId: (item.product as any).originalProductId || item.product.id,
          name: item.product.name,
          quantity: item.quantity,
          price: item.product.sellingPrice,
          subtotal: item.product.sellingPrice * item.quantity
        };
        if ((item.product as any).variationType) {
          saleItem.variationType = (item.product as any).variationType;
        }
        if (item.product.categoryType) {
          saleItem.categoryType = item.product.categoryType;
        }
        return saleItem;
      });

      if (paymentMethod === 'QR_AUTO') {
        const saleId = await createPendingQRSale(
          clientName.trim(),
          saleItems,
          subtotal,
          total,
          discountVal,
          user?.id,
          user?.name,
          discountReason.trim() || undefined
        );
        setPendingSaleId(saleId);
        setIsProcessing(false); // Stop standard processing to show modal
        return;
      }

      await processPOSSale(
        clientName.trim(), // Empty string is handled in the DB layer (defaults to 'Cliente Ocasional')
        saleItems,
        subtotal,
        total,
        discountVal,
        paymentMethod,
        user?.id,
        user?.name,
        paymentMethod === 'Mixto' ? Number(mixedAmountCash) || 0 : undefined,
        paymentMethod === 'Mixto' ? Number(mixedAmountQR) || 0 : undefined,
        undefined,
        undefined,
        discountReason.trim() || undefined
      );

      // Descontar inventario localmente para UI instantánea
      const modificationsMap: Record<string, InventoryItem> = {};

      cart.forEach(item => {
        const productData = item.product as any;
        const vt = productData.variationType;

        if (vt && vt !== 'sealed') {
          // It's a decant variation. We must update the ORIGINAL product.
          const origId = productData.originalProductId;
          // Use the accumulated modifications if it exists, otherwise find original
          const baseProd = modificationsMap[origId] || products.find(p => p.id === origId);
          if (baseProd) {
            modificationsMap[origId] = {
              ...baseProd,
              decants5ml: vt === '5ml' ? Math.max(0, (baseProd.decants5ml || 0) - item.quantity) : baseProd.decants5ml,
              decants10ml: vt === '10ml' ? Math.max(0, (baseProd.decants10ml || 0) - item.quantity) : baseProd.decants10ml,
              decants30ml: vt === '30ml' ? Math.max(0, (baseProd.decants30ml || 0) - item.quantity) : baseProd.decants30ml,
            };
          }
        } else {
          // Normal sealed product (or perfume sealed variation)
          const id = productData.originalProductId || item.product.id;
          const baseProd = modificationsMap[id] || products.find(p => p.id === id) || item.product;
          modificationsMap[id] = {
            ...baseProd,
            units: Math.max(0, baseProd.units - item.quantity)
          };
        }
      });

      updateMultipleLocalInventoryItems(Object.values(modificationsMap));

      showToast('Venta procesada exitosamente', 'success');

      if (shouldPrint) {
        // IMPRESIÓN CON IFRAME OCULTO
        printReceipt({
          items: cart.map(item => ({
            name: item.product.name,
            quantity: item.quantity,
            price: item.product.sellingPrice
          })),
          subtotal,
          discount: discountVal,
          total,
          date: new Date(),
          paymentMethod,
          amountCash: paymentMethod === 'Mixto' ? Number(mixedAmountCash) || 0 : undefined,
          amountQR: paymentMethod === 'Mixto' ? Number(mixedAmountQR) || 0 : undefined
        });
      }

      // Reset POS state
      setCart([]);
      setClientName('');
      setGlobalDiscount('');
      setDiscountReason('');
      setDiscountWarning(null);
      setAmountReceived('');
      setPaymentMethod('Cash');
      setMixedAmountQR('');
      setMixedAmountCash('');
      setInputValue('');

    } catch (error) {
      console.error("Error processing sale:", error);
      showToast(error instanceof Error ? error.message : 'Error al procesar la venta', 'error');
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <>
      <div className="h-[calc(100vh-8rem)] min-h-[550px] flex flex-col lg:flex-row gap-4 lg:gap-6 bg-slate-50 lg:p-2">

      {/* Mobile Tabs */}
      <div className="lg:hidden flex bg-white border-b border-slate-200 sticky top-14 z-40 shrink-0">
        <button
          onClick={() => setActiveTab('catalog')}
          className={`flex-1 py-3 text-sm font-semibold border-b-2 transition-colors ${
            activeTab === 'catalog' ? 'border-cyan-500 text-cyan-600' : 'border-transparent text-slate-500 hover:text-slate-700'
          }`}
        >
          Productos
        </button>
        <button
          onClick={() => setActiveTab('cart')}
          className={`flex-1 py-3 text-sm font-semibold border-b-2 transition-colors flex items-center justify-center gap-2 ${
            activeTab === 'cart' ? 'border-cyan-500 text-cyan-600' : 'border-transparent text-slate-500 hover:text-slate-700'
          }`}
        >
          Ver Carrito
          {totalItems > 0 && (
            <span className={`px-2 py-0.5 rounded-full text-[10px] ${activeTab === 'cart' ? 'bg-cyan-100 text-cyan-700' : 'bg-slate-100 text-slate-600'}`}>
              {totalItems}
            </span>
          )}
        </button>
      </div>

      {/* Left Panel: Catalog */}
      <div className={`${activeTab === 'catalog' ? 'flex' : 'hidden'} lg:flex w-full lg:w-2/3 flex-col h-full bg-white lg:rounded-2xl lg:shadow-sm lg:border lg:border-slate-200 overflow-hidden`}>
        {/* Header & Search */}
        <div className="p-4 lg:p-5 border-b border-slate-100 flex items-center justify-between gap-4 shrink-0">
          <h2 className="hidden lg:flex text-xl font-semibold text-slate-800 items-center gap-2">
            <Sparkles className="w-6 h-6 text-cyan-500" />
            Catálogo
          </h2>
          <div className="relative w-full max-w-md">
            {isLoading ? (
              <Loader2 className="absolute left-3 top-1/2 -translate-y-1/2 text-cyan-500 w-4 h-4 animate-spin" />
            ) : (
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
            )}
            <input
              type="text"
              placeholder="Buscar esencia, crema..."
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && inputValue.trim() !== '') {
                  const searchTerm = inputValue.trim();
                  // Find exact barcode match
                  const matchedProduct = products.find(p => p.barcode === searchTerm);
                  if (matchedProduct && hasAvailableStock(matchedProduct)) {
                    addToCart(matchedProduct);
                    setInputValue('');
                  }
                }
              }}
              className="w-full pl-9 pr-4 py-2.5 text-sm border border-slate-200 rounded-xl focus:ring-cyan-500 focus:border-cyan-500 bg-slate-50 transition-colors"
            />
          </div>
        </div>

        {/* Product Grid */}
        <div className="flex-1 p-5 bg-slate-50/50 min-h-0 relative">
          {filteredProducts.length === 0 ? (
            <div className="h-full flex items-center justify-center text-slate-400 text-sm absolute inset-0">
              No se encontraron productos disponibles.
            </div>
          ) : (
            <div className="h-full w-full absolute inset-0 p-5">
              <VirtuosoGrid
                style={{ height: '100%', width: '100%' }}
                totalCount={filteredProducts.length}
                listClassName="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-5 pb-10"
                itemClassName="flex flex-col h-full"
                itemContent={(index) => {
                  const product = filteredProducts[index];
                  const cartItem = cart.find(c => c.product.id === product.id);
                  const cartQuantity = cartItem ? cartItem.quantity : 0;

                  return (
                    <ProductCard
                      key={product.id}
                      product={product}
                      cartQuantity={cartQuantity}
                      onAddToCart={addToCart}
                    />
                  );
                }}
              />
            </div>
          )}
        </div>
      </div>

      {/* Right Panel: Cart & Checkout */}
      <div className={`${activeTab === 'cart' ? 'flex' : 'hidden'} lg:flex w-full lg:w-1/3 flex-col h-full bg-white lg:rounded-2xl lg:shadow-sm lg:border lg:border-slate-200 overflow-y-auto lg:overflow-hidden pb-28 lg:pb-0`}>
        <div className="hidden lg:flex p-5 lg:p-3 border-b border-slate-100 items-center justify-between shrink-0">
          <h2 className="text-lg lg:text-base font-semibold text-slate-800 flex items-center gap-2">
            <ShoppingCart className="w-5 h-5 lg:w-4 lg:h-4 text-cyan-500" />
            Venta Actual
          </h2>
          <span className="bg-cyan-50 text-cyan-700 border border-cyan-100 px-2.5 py-1 rounded-full text-xs font-medium">
            {cart.reduce((sum, item) => sum + item.quantity, 0)} ítems
          </span>
        </div>

        {/* Cart Items List */}
        <div className="flex-1 overflow-y-auto min-h-0 border-b border-slate-100 mb-2 lg:mb-0 p-3 lg:p-3 space-y-3 lg:space-y-2 bg-slate-50/30">
          {cart.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-slate-400 gap-4">
              <div className="w-16 h-16 bg-slate-100 rounded-full flex items-center justify-center">
                <ShoppingCart className="w-8 h-8 text-slate-300" />
              </div>
              <p className="text-sm text-slate-500">El carrito está vacío</p>
            </div>
          ) : (
            cart.map(item => (
              <div key={item.product.id} className="flex flex-row items-center bg-white border border-slate-100 p-3 rounded-2xl shadow-sm hover:border-slate-200 transition-colors gap-3">
                <div className="flex-1 min-w-0">
                  <h4 className="text-sm font-medium text-slate-800 leading-snug line-clamp-2">{item.product.name}</h4>
                  <div className="text-[11px] text-slate-500 font-medium mt-0.5">Bs. {item.product.sellingPrice} c/u</div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <div className="flex items-center gap-1 bg-slate-50 border border-slate-200 rounded-xl p-0.5">
                    <button
                      onClick={() => updateQuantity(item.product.id, -1)}
                      className="p-1.5 text-slate-600 hover:bg-white hover:shadow-sm rounded-lg transition-all"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <span className="w-6 text-center text-sm font-semibold text-slate-800">{item.quantity}</span>
                    <button
                      onClick={() => updateQuantity(item.product.id, 1)}
                      disabled={item.quantity >= item.product.units}
                      className="p-1.5 text-slate-600 hover:bg-white hover:shadow-sm rounded-lg transition-all disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:shadow-none"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="text-right w-16">
                    <div className="text-sm font-bold text-slate-900">Bs. {item.quantity * item.product.sellingPrice}</div>
                  </div>

                  <button onClick={() => removeFromCart(item.product.id)} className="text-red-400 hover:text-red-600 transition-colors p-1.5 hover:bg-red-50 rounded-lg">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Checkout Section */}
        <div className="p-3 lg:p-4 bg-white space-y-3 lg:space-y-3 shadow-[0_-4px_6px_-1px_rgba(0,0,0,0.02)] z-10 shrink-0">

          <div className="space-y-3 lg:space-y-3">
            <div>
              <label className="block text-[10px] lg:text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-1">Cliente (Opcional)</label>
              <input
                type="text"
                placeholder="Cliente Ocasional"
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                className="w-full px-3 py-2 lg:px-3 lg:py-1.5 text-sm border border-slate-200 rounded-xl lg:rounded-lg focus:ring-cyan-500 focus:border-cyan-500 transition-colors bg-slate-50 focus:bg-white"
              />
            </div>

            <div>
              <label className="block text-[10px] lg:text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-1">Método de Pago</label>
              <div className={`grid ${ENABLE_QR_AUTO ? 'grid-cols-4' : 'grid-cols-3'} gap-2 lg:gap-2`}>
                <button
                  type="button"
                  onClick={() => setPaymentMethod('Cash')}
                  className={`flex flex-row lg:flex-col items-center justify-center gap-1.5 lg:gap-1 py-2 lg:py-2 px-2 text-sm lg:text-xs font-medium border-2 lg:border rounded-xl lg:rounded-lg transition-all ${
                    paymentMethod === 'Cash'
                      ? 'border-cyan-400 bg-cyan-50 text-cyan-700 shadow-sm'
                      : 'border-slate-100 text-slate-600 hover:border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <Banknote className={`w-4 h-4 lg:w-5 lg:h-5 ${paymentMethod === 'Cash' ? 'text-cyan-500' : 'text-slate-400'}`} />
                  <span>Efectivo</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPaymentMethod('QR');
                    setAmountReceived('');
                  }}
                  className={`flex flex-row lg:flex-col items-center justify-center gap-1.5 lg:gap-1 py-2 lg:py-2 px-2 text-sm lg:text-xs font-medium border-2 lg:border rounded-xl lg:rounded-lg transition-all ${
                    paymentMethod === 'QR'
                      ? 'border-cyan-400 bg-cyan-50 text-cyan-700 shadow-sm'
                      : 'border-slate-100 text-slate-600 hover:border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <CreditCard className={`w-4 h-4 lg:w-5 lg:h-5 ${paymentMethod === 'QR' ? 'text-cyan-500' : 'text-slate-400'}`} />
                  <span>QR / Transf.</span>
                </button>
                {ENABLE_QR_AUTO && (
                  <button
                    type="button"
                    onClick={() => {
                      setPaymentMethod('QR_AUTO');
                      setAmountReceived('');
                    }}
                    className={`flex flex-row lg:flex-col items-center justify-center gap-1.5 lg:gap-1 py-2 lg:py-2 px-2 text-sm lg:text-xs font-medium border-2 lg:border rounded-xl lg:rounded-lg transition-all relative overflow-hidden ${
                      paymentMethod === 'QR_AUTO'
                        ? 'border-indigo-400 bg-indigo-50 text-indigo-700 shadow-sm'
                        : 'border-slate-100 text-slate-600 hover:border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <QrCode className={`w-4 h-4 lg:w-5 lg:h-5 ${paymentMethod === 'QR_AUTO' ? 'text-indigo-500' : 'text-slate-400'}`} />
                    <span>QR Auto</span>
                    <span className="absolute -top-1 -right-1 bg-indigo-500 text-white text-[8px] font-bold px-1.5 py-0.5 rounded-bl-lg">Beta</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setPaymentMethod('Mixto')}
                  className={`flex flex-row lg:flex-col items-center justify-center gap-1.5 lg:gap-1 py-2 lg:py-2 px-2 text-sm lg:text-xs font-medium border-2 lg:border rounded-xl lg:rounded-lg transition-all ${
                    paymentMethod === 'Mixto'
                      ? 'border-cyan-400 bg-cyan-50 text-cyan-700 shadow-sm'
                      : 'border-slate-100 text-slate-600 hover:border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex -space-x-1">
                    <Banknote className={`w-4 h-4 lg:w-4 lg:h-4 ${paymentMethod === 'Mixto' ? 'text-cyan-500' : 'text-slate-400'}`} />
                    <CreditCard className={`w-4 h-4 lg:w-4 lg:h-4 ${paymentMethod === 'Mixto' ? 'text-cyan-500' : 'text-slate-400'}`} />
                  </div>
                  <span>Mixto</span>
                </button>
              </div>
            </div>

            {paymentMethod === 'Mixto' && (
              <div className="grid grid-cols-2 gap-3 mt-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Monto en QR</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="0.00"
                    value={mixedAmountQR}
                    onChange={(e) => {
                      const val = e.target.value;
                      setMixedAmountQR(val ? Number(val) : '');
                      if (val) {
                        const newQR = Number(val);
                        if (newQR <= total) {
                          setMixedAmountCash(Number((total - newQR).toFixed(2)));
                        } else {
                          setMixedAmountCash(0);
                        }
                      } else {
                        setMixedAmountCash(total);
                      }
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl focus:ring-cyan-500 focus:border-cyan-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Monto Efectivo</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="0.00"
                    value={mixedAmountCash}
                    onChange={(e) => {
                      const val = e.target.value;
                      setMixedAmountCash(val ? Number(val) : '');
                      if (val) {
                        const newCash = Number(val);
                        if (newCash <= total) {
                          setMixedAmountQR(Number((total - newCash).toFixed(2)));
                        } else {
                          setMixedAmountQR(0);
                        }
                      } else {
                        setMixedAmountQR(total);
                      }
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl focus:ring-cyan-500 focus:border-cyan-500"
                  />
                </div>
              </div>
            )}
          </div>

          <div className="pt-3 lg:pt-2 space-y-3 lg:space-y-2">
            <div className="flex justify-between items-center text-slate-500 text-sm lg:text-xs">
              <span className="font-medium">Subtotal</span>
              <span className="font-semibold text-slate-700">Bs. {subtotal.toFixed(2)}</span>
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between items-center text-slate-500 text-sm lg:text-xs">
                <span className="font-medium flex items-center gap-1.5">
                  Descuento Global (Bs):
                  {discountAmount > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold">
                      -{discountPercent.toFixed(1)}%
                    </span>
                  )}
                </span>
                <input
                  type="number"
                  min="0"
                  max={subtotal > 0 ? subtotal : undefined}
                  step="0.01"
                  placeholder="0.00"
                  value={globalDiscount}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === '') {
                      setGlobalDiscount('');
                      setDiscountReason('');
                      setDiscountWarning(null);
                      return;
                    }
                    const numVal = Number(val);
                    if (Number.isNaN(numVal) || numVal < 0) {
                      setGlobalDiscount(0);
                      setDiscountWarning('El descuento no puede ser negativo');
                      return;
                    }
                    if (numVal > subtotal) {
                      setGlobalDiscount(roundCurrency(subtotal));
                      setDiscountWarning(`Máximo permitido: subtotal (Bs. ${subtotal.toFixed(2)})`);
                    } else {
                      setGlobalDiscount(numVal);
                      setDiscountWarning(null);
                      if (numVal <= 0) setDiscountReason('');
                    }
                  }}
                  className="w-24 text-right px-2 py-1 bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-cyan-500 text-slate-700 font-semibold"
                />
              </div>

              {discountAmount > 0 && (
                <div className="flex justify-between items-center px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs">
                  <span className="font-semibold">Descuento aplicado ({discountPercent.toFixed(1)}%)</span>
                  <span className="font-bold">- Bs. {discountAmount.toFixed(2)}</span>
                </div>
              )}

              {discountWarning && (
                <p className="text-[11px] text-amber-600 font-medium text-right">{discountWarning}</p>
              )}

              {discountAmount > 0 && (
                <input
                  type="text"
                  maxLength={120}
                  placeholder="Detalle o motivo (ej. Promoción de decants)"
                  value={discountReason}
                  onChange={(e) => setDiscountReason(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs border border-amber-200 rounded-lg focus:ring-amber-500 focus:border-amber-500 bg-amber-50/40 focus:bg-white text-slate-700"
                />
              )}
            </div>

            <div className="flex justify-between items-end pt-2 border-t border-slate-100">
              <span className="text-slate-500 font-medium text-sm lg:text-xs">Total a Pagar</span>
              <span className="text-3xl lg:text-2xl font-bold text-slate-900 tracking-tight">Bs. {total.toFixed(2)}</span>
            </div>

            {cart.length > 0 && (paymentMethod === 'Cash' || (paymentMethod === 'Mixto' && cashDue > 0)) && (
              <div className="pt-2 border-t border-slate-100 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-medium text-slate-600">
                    Monto recibido (Bs.):
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      placeholder={cashDue.toFixed(2)}
                      value={amountReceived}
                      onChange={(e) => setAmountReceived(e.target.value ? Number(e.target.value) : '')}
                      className="w-24 text-right px-2 py-1 text-xs border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-cyan-500 text-slate-700 font-semibold"
                    />
                    {amountReceived !== '' && (
                      <button
                        type="button"
                        onClick={() => setAmountReceived('')}
                        className="text-[11px] text-slate-400 hover:text-slate-600 px-1"
                        title="Limpiar monto recibido"
                      >
                        ✕
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setAmountReceived(Number(cashDue.toFixed(2)))}
                    className="px-2 py-1 text-[11px] font-medium bg-cyan-50 text-cyan-700 border border-cyan-200 rounded-md hover:bg-cyan-100 transition-colors"
                  >
                    Exacto
                  </button>
                  {[10, 20, 50, 100].map((bill) => (
                    <button
                      key={bill}
                      type="button"
                      onClick={() => setAmountReceived(Number(((Number(amountReceived) || 0) + bill).toFixed(2)))}
                      className="px-2 py-1 text-[11px] font-medium bg-slate-100 text-slate-700 border border-slate-200 rounded-md hover:bg-slate-200 transition-colors"
                    >
                      +{bill}
                    </button>
                  ))}
                </div>

                {amountReceived !== '' && (
                  <div className={`flex justify-between items-center text-xs font-semibold px-2.5 py-1.5 rounded-lg ${
                    Number(amountReceived) >= cashDue
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-100'
                      : 'bg-amber-50 text-amber-700 border border-amber-100'
                  }`}>
                    <span>{Number(amountReceived) >= cashDue ? 'Vuelto a entregar:' : 'Falta en efectivo:'}</span>
                    <span>
                      Bs. {Math.abs(Number(amountReceived) - cashDue).toFixed(2)}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex gap-2">
            <button
              onClick={() => handleProcessSale(false)}
              disabled={cart.length === 0 || isProcessing}
              className="flex-1 py-4 lg:py-3 bg-slate-600 text-white rounded-xl font-bold text-[13px] lg:text-xs hover:bg-slate-700 disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed transition-all flex items-center justify-center gap-1 shadow-sm active:scale-[0.98]"
            >
              {isProcessing ? (
                <span className="animate-pulse flex items-center gap-1">
                  <Sparkles className="w-4 h-4 animate-spin" /> Proc...
                </span>
              ) : (
                <>
                  Cobrar (Sin Imprimir)
                </>
              )}
            </button>
            <button
              onClick={() => handleProcessSale(true)}
              disabled={cart.length === 0 || isProcessing}
              className="flex-1 py-4 lg:py-3 bg-cyan-500 text-white rounded-xl font-bold text-[13px] lg:text-xs hover:bg-cyan-600 disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed transition-all flex items-center justify-center gap-1 shadow-[0_4px_14px_0_rgba(6,182,212,0.39)] hover:shadow-[0_6px_20px_rgba(6,182,212,0.23)] disabled:shadow-none active:scale-[0.98]"
            >
              {isProcessing ? (
                <span className="animate-pulse flex items-center gap-1">
                  <Sparkles className="w-4 h-4 animate-spin" /> Procesando...
                </span>
              ) : (
                <>
                  <ShoppingCart className="w-4 h-4" />
                  Cobrar e Imprimir
                </>
              )}
            </button>
          </div>
        </div>
      </div>

    </div>

    {pendingSaleId && (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
        <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6 flex flex-col items-center text-center">

          <div className="w-16 h-16 bg-indigo-50 text-indigo-600 rounded-full flex items-center justify-center mb-4 relative">
             <QrCode className="w-8 h-8" />
             {isProcessing ? (
               <CheckCircle2 className="w-6 h-6 text-green-500 absolute -bottom-1 -right-1 bg-white rounded-full" />
             ) : (
               <Loader2 className="w-6 h-6 animate-spin text-indigo-400 absolute -bottom-1 -right-1 bg-white rounded-full" />
             )}
          </div>

          <h3 className="text-xl font-bold text-slate-800 mb-2">
             Esperando Confirmación
          </h3>
          <p className="text-slate-500 text-sm mb-6">
             Por favor, pide al cliente que escanee el código QR y transfiera exactamente
             <strong className="text-slate-800 ml-1">Bs. {total.toFixed(2)}</strong>.
             El ticket se imprimirá solo.
          </p>

          <div className="text-4xl font-black text-indigo-600 tabular-nums mb-8 tracking-tight">
            {formatTime(timeLeft)}
          </div>

          <div className="w-full space-y-3">
             <button
               onClick={() => finalizePendingSale(pendingSaleId, true)}
               disabled={isProcessing}
               className="w-full py-3 bg-indigo-600 text-white rounded-xl font-bold hover:bg-indigo-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
             >
                {isProcessing ? <Loader2 className="w-5 h-5 animate-spin" /> : <CheckCircle2 className="w-5 h-5" />}
                Confirmar e Imprimir Manual
             </button>

             <button
               onClick={async () => {
                 setIsProcessing(true);
                 try {
                   await cancelPendingQRSale(pendingSaleId);
                   setPendingSaleId(null);
                 } catch (e) {
                   showToast('Error al cancelar la orden', 'error');
                 } finally {
                   setIsProcessing(false);
                 }
               }}
               disabled={isProcessing}
               className="w-full py-3 bg-white border border-slate-200 text-slate-600 rounded-xl font-bold hover:bg-slate-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
             >
                <XCircle className="w-5 h-5" />
                Cancelar Venta
             </button>
          </div>
        </div>
      </div>
    )}

    {selectedVariationProduct && (
      <VariationModal
        isOpen={variationModalOpen}
        onClose={() => setVariationModalOpen(false)}
        product={selectedVariationProduct}
        onAddToCart={handleVariationAddToCart}
      />
    )}
    </>
  );
};

export default POS;
