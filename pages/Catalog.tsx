import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  Package,
  ShoppingBag,
  Filter,
  Search,
  MapPin,
  X,
  Plus,
  Minus,
  ArrowLeft,
} from 'lucide-react';
import localforage from 'localforage';
import {
  getCatalogConfig,
  getPublicCatalogItemsByIds,
  subscribePublicCatalogItems,
} from '../services/db';
import { PublicCatalogItem } from '../types';
import { getEffectiveOriginalPrice } from '../utils/pricing';
import {
  isSealedAvailable,
  isVisibleInPublicCatalog,
} from '../utils/decants';
import {
  dedupeCatalogProductsById,
  evaluateCartItemAvailability,
  filterCatalogProductsByQuery,
  matchesFeaturedBrand,
} from '../utils/catalogFilters';
import ProductCarousel from '../components/ProductCarousel';
import { useToast } from '../context/ToastContext';

const WHATSAPP_NUMBER = "59164923445";
const MAPS_LINK = "https://maps.app.goo.gl/8PiqjrSL9DDWsgan8?g_st=ac";
const CATALOG_CACHE_KEY = 'pieldivina_public_catalog_swr_v1';
const PAGE_SIZE = 24;

interface CatalogCachePayload {
  items: any[];
  featuredBrands: string[];
  updatedAt: number;
}

// Deterministic visible snowflakes for light background (Option 2A: ice blue & soft turquoise)
const SNOWFLAKES = [
  { id: 1, left: '3%', size: 15, opacity: 0.72, duration: 14, delay: -2, drift: '18px', color: '#7dd3fc', desktopOnly: false },
  { id: 2, left: '8%', size: 20, opacity: 0.62, duration: 18, delay: -7, drift: '-14px', color: '#5eead4', desktopOnly: true },
  { id: 3, left: '13%', size: 14, opacity: 0.78, duration: 12, delay: -4, drift: '14px', color: '#7dd3fc', desktopOnly: false },
  { id: 4, left: '18%', size: 18, opacity: 0.65, duration: 20, delay: -11, drift: '-20px', color: '#5eead4', desktopOnly: false },
  { id: 5, left: '23%', size: 13, opacity: 0.75, duration: 15, delay: -1, drift: '16px', color: '#7dd3fc', desktopOnly: true },
  { id: 6, left: '28%', size: 22, opacity: 0.6, duration: 19, delay: -9, drift: '-12px', color: '#5eead4', desktopOnly: false },
  { id: 7, left: '33%', size: 16, opacity: 0.72, duration: 13, delay: -5, drift: '15px', color: '#7dd3fc', desktopOnly: false },
  { id: 8, left: '38%', size: 19, opacity: 0.64, duration: 17, delay: -14, drift: '-18px', color: '#5eead4', desktopOnly: true },
  { id: 9, left: '43%', size: 14, opacity: 0.8, duration: 14, delay: -3, drift: '12px', color: '#7dd3fc', desktopOnly: false },
  { id: 10, left: '48%', size: 21, opacity: 0.6, duration: 21, delay: -8, drift: '-16px', color: '#5eead4', desktopOnly: false },
  { id: 11, left: '53%', size: 15, opacity: 0.74, duration: 15, delay: -12, drift: '20px', color: '#7dd3fc', desktopOnly: true },
  { id: 12, left: '58%', size: 18, opacity: 0.68, duration: 16, delay: -6, drift: '-14px', color: '#5eead4', desktopOnly: false },
  { id: 13, left: '63%', size: 16, opacity: 0.76, duration: 13, delay: -10, drift: '14px', color: '#7dd3fc', desktopOnly: false },
  { id: 14, left: '68%', size: 23, opacity: 0.58, duration: 22, delay: -2, drift: '-18px', color: '#5eead4', desktopOnly: true },
  { id: 15, left: '73%', size: 14, opacity: 0.82, duration: 14, delay: -13, drift: '12px', color: '#7dd3fc', desktopOnly: false },
  { id: 16, left: '78%', size: 18, opacity: 0.66, duration: 18, delay: -5, drift: '-15px', color: '#5eead4', desktopOnly: false },
  { id: 17, left: '83%', size: 13, opacity: 0.78, duration: 15, delay: -9, drift: '17px', color: '#7dd3fc', desktopOnly: true },
  { id: 18, left: '88%', size: 20, opacity: 0.62, duration: 19, delay: -4, drift: '-12px', color: '#5eead4', desktopOnly: false },
  { id: 19, left: '93%', size: 16, opacity: 0.74, duration: 13, delay: -11, drift: '14px', color: '#7dd3fc', desktopOnly: false },
  { id: 20, left: '97%', size: 17, opacity: 0.68, duration: 17, delay: -6, drift: '-16px', color: '#5eead4', desktopOnly: false },
  { id: 21, left: '25%', size: 15, opacity: 0.7, duration: 16, delay: -15, drift: '12px', color: '#7dd3fc', desktopOnly: false },
  { id: 22, left: '71%', size: 16, opacity: 0.72, duration: 16, delay: -1, drift: '-14px', color: '#5eead4', desktopOnly: false },
];

// Cart Item type
interface CartItem {
  product: any;
  quantity: number;
}

const Catalog = () => {
  // === ALL HOOKS AT THE TOP (React Rules of Hooks) ===
  const [allProducts, setAllProducts] = useState<PublicCatalogItem[]>([]);
  const [featuredBrands, setFeaturedBrands] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRevalidating, setIsRevalidating] = useState(false);
  const [hasLiveSnapshot, setHasLiveSnapshot] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Navigation / Search state
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [isViewingAllCatalog, setIsViewingAllCatalog] = useState(false);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  // Header UI state
  const [showSearchDropdown, setShowSearchDropdown] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Product Quick-View Bottom-Sheet / Modal state
  const [selectedProduct, setSelectedProduct] = useState<PublicCatalogItem | null>(null);
  const [selectedProductOutOfStock, setSelectedProductOutOfStock] = useState(false);
  const [modalQuantity, setModalQuantity] = useState(1);

  // Cart & Location state
  const [cart, setCart] = useState<CartItem[]>([]);
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [isValidatingCheckout, setIsValidatingCheckout] = useState(false);
  const [isLocationModalOpen, setIsLocationModalOpen] = useState(false);
  const notifiedOutOfStockIdsRef = useRef<Set<string>>(new Set());
  const selectedOutOfStockNotifiedRef = useRef<string | null>(null);

  const { showToast } = useToast();

  const isPureState = !searchQuery && !isViewingAllCatalog;

  // Focus search input when expanded
  useEffect(() => {
    if (isSearchOpen) {
      const timer = setTimeout(() => {
        searchInputRef.current?.focus();
      }, 60);
      return () => clearTimeout(timer);
    }
  }, [isSearchOpen]);

  // Reset modal quantity & bind Escape key when product modal opens/changes product
  const selectedProductId = selectedProduct?.id ?? null;
  useEffect(() => {
    if (!selectedProductId) {
      setSelectedProductOutOfStock(false);
      selectedOutOfStockNotifiedRef.current = null;
      return;
    }
    setModalQuantity(1);
    setSelectedProductOutOfStock(false);
    selectedOutOfStockNotifiedRef.current = null;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedProduct(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedProductId]);

  // Reset visible count whenever search/view changes
  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [searchQuery, isViewingAllCatalog]);

  // Real-time catalog subscription (single onSnapshot) + localforage instant initial paint
  useEffect(() => {
    let isMounted = true;
    let hasReceivedLiveData = false;
    let latestBrands: string[] = [];

    const hydrateFromLocalCache = async () => {
      try {
        const cached = await localforage.getItem<CatalogCachePayload>(CATALOG_CACHE_KEY);
        if (
          isMounted &&
          !hasReceivedLiveData &&
          cached &&
          Array.isArray(cached.items) &&
          cached.items.length > 0
        ) {
          const validCachedItems = dedupeCatalogProductsById(cached.items);
          if (validCachedItems.length > 0) {
            setAllProducts(validCachedItems);
            if (Array.isArray(cached.featuredBrands) && latestBrands.length === 0) {
              latestBrands = cached.featuredBrands;
              setFeaturedBrands(cached.featuredBrands);
            }
            setIsLoading(false);
          }
        }
      } catch (cacheErr) {
        console.warn("Could not read catalog cache:", cacheErr);
      }
    };

    const loadCatalogConfig = async () => {
      try {
        const config = await getCatalogConfig();
        const brands = Array.isArray(config?.featuredBrands) ? config.featuredBrands : [];
        if (isMounted) {
          latestBrands = brands;
          setFeaturedBrands(brands);
        }
      } catch (configErr) {
        console.warn("Could not load catalog config:", configErr);
      }
    };

    setIsRevalidating(true);
    hydrateFromLocalCache();
    loadCatalogConfig();

    const unsubscribe = subscribePublicCatalogItems(
      (items, meta) => {
        if (!isMounted) return;
        const availableItems = dedupeCatalogProductsById(items);
        hasReceivedLiveData = true;
        setAllProducts(availableItems);
        setHasLiveSnapshot(true);
        setErrorMsg(null);
        setIsLoading(false);

        if (!meta.fromCache) {
          setIsRevalidating(false);
          localforage
            .setItem<CatalogCachePayload>(CATALOG_CACHE_KEY, {
              items: availableItems,
              featuredBrands: latestBrands,
              updatedAt: Date.now(),
            })
            .catch((saveErr) => console.warn("Could not save catalog cache:", saveErr));
        }
      },
      (error) => {
        if (!isMounted) return;
        const errorStr = String(error?.message || error);
        setErrorMsg(
          errorStr
            ? `No se pudo sincronizar el catálogo en tiempo real: ${errorStr}`
            : "Error al conectar con la base de datos."
        );
        setIsRevalidating(false);
        setIsLoading(false);
      }
    );

    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, []);

  const liveProductMap = useMemo(() => {
    const map = new Map<string, PublicCatalogItem>();
    for (const p of allProducts) {
      if (p.id) map.set(p.id, p);
    }
    return map;
  }, [allProducts]);

  // Keep open Quick-View modal synchronized with live stock updates
  useEffect(() => {
    if (!selectedProductId || !hasLiveSnapshot) return;
    const live = liveProductMap.get(selectedProductId);
    if (!live || !isVisibleInPublicCatalog(live)) {
      setSelectedProductOutOfStock(true);
      if (selectedOutOfStockNotifiedRef.current !== selectedProductId) {
        selectedOutOfStockNotifiedRef.current = selectedProductId;
        showToast('Este producto se agotó y ya no está disponible.', 'error');
      }
      return;
    }

    setSelectedProductOutOfStock(false);
    selectedOutOfStockNotifiedRef.current = null;
    setSelectedProduct((prev) => (prev && prev.id === live.id ? live : prev));
    if (isSealedAvailable(live)) {
      setModalQuantity((q) => Math.min(Math.max(1, q), Number(live.units || 1)));
    }
  }, [liveProductMap, selectedProductId, hasLiveSnapshot, showToast]);

  // Keep cart products synchronized with live stock updates and warn if any item sells out
  useEffect(() => {
    if (!hasLiveSnapshot || cart.length === 0) return;

    const newlyOutOfStock: string[] = [];
    let needsUpdate = false;
    const nextCart = cart.map((entry) => {
      const live = liveProductMap.get(entry.product.id);
      if (live) {
        notifiedOutOfStockIdsRef.current.delete(entry.product.id);
        if (live !== entry.product) {
          needsUpdate = true;
          return { ...entry, product: live };
        }
        return entry;
      }
      if (!notifiedOutOfStockIdsRef.current.has(entry.product.id)) {
        notifiedOutOfStockIdsRef.current.add(entry.product.id);
        newlyOutOfStock.push(entry.product.name);
      }
      return entry;
    });

    if (needsUpdate) {
      setCart(nextCart);
    }
    for (const productName of newlyOutOfStock) {
      showToast(
        `"${productName}" se agotó y ya no está disponible.`,
        'error'
      );
    }
  }, [liveProductMap, hasLiveSnapshot, cart, showToast]);

  // Search filter + ID-based deduplication (never discards distinct products with same name/brand/capacity)
  const dedupedProducts = useMemo(() => {
    const filtered =
      isSearching && searchQuery.trim() !== ''
        ? filterCatalogProductsByQuery(allProducts, searchQuery)
        : allProducts;

    return dedupeCatalogProductsById(filtered);
  }, [allProducts, searchQuery, isSearching]);

  // Carousel datasets for home pure state
  const carouselData = useMemo(() => {
    if (!isPureState || allProducts.length === 0) {
      return { newArrivals: [], popular: [], brandCarousels: [] };
    }

    const newArrivals = [...allProducts].reverse().slice(0, 10);

    // Deterministic "popular" order by stock so carousels don't jump on re-render
    const popular = [...allProducts]
      .sort((a, b) => (b.units || 0) - (a.units || 0))
      .slice(0, 10);

    const brandCarousels = featuredBrands
      .map((brandName) => {
        const products = allProducts
          .filter((p) => matchesFeaturedBrand(p.brand, brandName))
          .slice(0, 10);
        return { name: brandName, products };
      })
      .filter((c) => c.products.length > 0);

    return {
      newArrivals,
      popular,
      brandCarousels,
    };
  }, [isPureState, allProducts, featuredBrands]);

  // === HANDLERS ===
  const handleSearchChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setSearchQuery(val);
    if (val.trim() !== '') {
      setIsSearching(true);
      setShowSearchDropdown(true);
    } else {
      setIsSearching(false);
      setShowSearchDropdown(false);
    }
  };

  const handleSearchSelect = (product: any) => {
    setShowSearchDropdown(false);
    setIsSearchOpen(false);
    setSelectedProduct(product);
  };

  const handleSearchSubmit = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      setShowSearchDropdown(false);
      if (searchQuery.trim() !== '') {
        setIsSearching(true);
        setIsViewingAllCatalog(true);
        setIsSearchOpen(false);
      }
    }
  };

  const handleReturnToHome = () => {
    setSearchQuery('');
    setIsSearching(false);
    setShowSearchDropdown(false);
    setIsSearchOpen(false);
    setIsViewingAllCatalog(false);
  };

  const addToCart = (product: PublicCatalogItem, quantityToAdd: number = 1) => {
    const live = hasLiveSnapshot ? liveProductMap.get(product.id) : product;
    if (!live || !isVisibleInPublicCatalog(live) || !isSealedAvailable(live)) {
      showToast(`"${product.name}" ya no tiene stock disponible.`, 'error');
      return;
    }

    const maxAvailable = Number(live.units || 0);
    const existingItem = cart.find((item) => item.product.id === live.id);
    const currentQty = existingItem ? existingItem.quantity : 0;
    const requestedTotal = currentQty + quantityToAdd;

    if (requestedTotal > maxAvailable) {
      showToast(
        `Solo quedan ${maxAvailable} unidad(es) disponibles de ${live.name}.`,
        'error'
      );
      return;
    }

    setCart((prev) => {
      const existing = prev.find((item) => item.product.id === live.id);
      if (existing) {
        return prev.map((item) =>
          item.product.id === live.id
            ? { ...item, product: live, quantity: item.quantity + quantityToAdd }
            : item
        );
      }
      return [...prev, { product: live, quantity: quantityToAdd }];
    });
    showToast(
      quantityToAdd > 1
        ? `${quantityToAdd}x ${live.name} agregados al carrito`
        : `${live.name} agregado al carrito`,
      'success'
    );
  };

  const removeFromCart = (productId: string) => {
    notifiedOutOfStockIdsRef.current.delete(productId);
    setCart((prev) => prev.filter((item) => item.product.id !== productId));
  };

  const updateQuantity = (productId: string, delta: number) => {
    setCart((prev) =>
      prev.map((item) => {
        if (item.product.id === productId) {
          const newQ = item.quantity + delta;
          if (newQ <= 0) return { ...item, quantity: 1 };
          const live = hasLiveSnapshot ? liveProductMap.get(productId) : item.product;
          if (delta > 0 && live && isSealedAvailable(live)) {
            const maxUnits = Number(live.units || 0);
            if (newQ > maxUnits) {
              showToast(
                `Solo quedan ${maxUnits} unidad(es) disponibles de ${live.name}.`,
                'error'
              );
              return { ...item, quantity: maxUnits };
            }
          }
          return { ...item, quantity: newQ };
        }
        return item;
      })
    );
  };

  const cartAvailability = useMemo(() => {
    return cart.map((item) => {
      const live = hasLiveSnapshot ? liveProductMap.get(item.product.id) : item.product;
      return {
        item,
        availability: evaluateCartItemAvailability(live, item.quantity),
      };
    });
  }, [cart, liveProductMap, hasLiveSnapshot]);

  const hasCartAvailabilityIssues = useMemo(
    () => cartAvailability.some(({ availability }) => !availability.canFulfillSealed),
    [cartAvailability]
  );

  const cartTotal = cart.reduce((total, item) => {
    const price = item.product.sellingPrice;
    return total + (price || 0) * item.quantity;
  }, 0);

  const handleCheckout = async () => {
    if (cart.length === 0 || isValidatingCheckout) return;

    setIsValidatingCheckout(true);
    try {
      const freshById = await getPublicCatalogItemsByIds(
        cart.map((item) => item.product.id)
      );

      const issues: string[] = [];
      const updatedCart: CartItem[] = [];

      for (const item of cart) {
        const fresh = freshById.get(item.product.id) ?? null;
        const check = evaluateCartItemAvailability(fresh, item.quantity);

        if (check.status === 'out_of_stock') {
          issues.push(`${item.product.name} (agotado)`);
          updatedCart.push(item);
        } else if (check.status === 'insufficient_stock') {
          issues.push(`${item.product.name} (solo quedan ${check.availableSealed})`);
          updatedCart.push(fresh ? { ...item, product: fresh } : item);
        } else {
          updatedCart.push(fresh ? { ...item, product: fresh } : item);
        }
      }

      setCart(updatedCart);

      if (issues.length > 0) {
        showToast(
          `Disponibilidad actualizada — revisa tu carrito: ${issues.join(', ')}`,
          'error'
        );
        return;
      }

      let message = `¡Hola! Me gustaría hacer un pedido:\n\n`;
      updatedCart.forEach((item) => {
        const { product, quantity } = item;
        const price = product.sellingPrice;
        message += `- ${quantity}x ${product.name} ${product.brand ? `(${product.brand})` : ''} - Bs. ${(price || 0).toFixed(2)}\n`;
      });
      const verifiedTotal = updatedCart.reduce(
        (sum, item) => sum + (item.product.sellingPrice || 0) * item.quantity,
        0
      );
      message += `\nTotal: Bs. ${verifiedTotal.toFixed(2)}`;

      const encoded = encodeURIComponent(message);
      window.open(`https://wa.me/${WHATSAPP_NUMBER}?text=${encoded}`, '_blank');
    } catch (error) {
      console.error('Error revalidating cart stock before checkout:', error);
      showToast(
        'No se pudo verificar el stock en tiempo real. Intenta nuevamente.',
        'error'
      );
    } finally {
      setIsValidatingCheckout(false);
    }
  };

  // === CONDITIONAL LOADING RENDER (Option L1: 3D spinning Christmas logo) ===
  if (isLoading) {
    return (
      <div className="min-h-screen bg-gradient-to-b from-gray-50 via-white to-[#effdf5] flex flex-col items-center justify-center px-6">
        <div className="relative flex items-center justify-center">
          {/* Soft glowing halo */}
          <div
            className="logo-loader-halo absolute -inset-4 rounded-full bg-gradient-to-tr from-[#18B5A0]/35 via-sky-300/25 to-amber-200/40 blur-xl"
            aria-hidden="true"
          />
          {/* 3D spinning Christmas logo */}
          <div className="logo-loader-3d relative w-28 h-28 sm:w-36 sm:h-36 rounded-3xl p-1 bg-gradient-to-br from-white via-[#d9f7f2] to-amber-200/80 shadow-[0_12px_36px_rgba(24,181,160,0.32)] ring-2 ring-[#18B5A0]/25">
            <div className="w-full h-full rounded-[20px] overflow-hidden bg-[#18B5A0]">
              <img
                src="/logo-navidad.jpeg"
                alt="Piel Divina LG"
                className="w-full h-full object-cover"
                onError={(e) => {
                  e.currentTarget.src = '/logo_piel_divina.jpeg';
                }}
              />
            </div>
          </div>
        </div>
        <p className="mt-6 text-sm font-bold tracking-[0.2em] uppercase text-[#0f766e]/80">
          Piel Divina LG
        </p>
      </div>
    );
  }

  const visibleGridProducts = dedupedProducts.slice(0, visibleCount);
  const hasMoreGrid = dedupedProducts.length > visibleCount;

  // Derived pricing & decants for Quick-View modal
  const modalOriginalPrice = selectedProduct
    ? getEffectiveOriginalPrice(selectedProduct.sellingPrice, selectedProduct.originalPrice)
    : undefined;
  const modalHasDiscount = Boolean(
    selectedProduct && modalOriginalPrice && modalOriginalPrice > selectedProduct.sellingPrice
  );
  const modalDiscountPercent =
    selectedProduct && modalHasDiscount && modalOriginalPrice
      ? Math.round(
          ((modalOriginalPrice - selectedProduct.sellingPrice) / modalOriginalPrice) * 100
        )
      : 0;

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col font-sans relative">
      {/* Visible Christmas Snowfall Overlay (Option 2A: ice blue & soft turquoise, GPU-only, non-interactive) */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden z-40" aria-hidden="true">
        {SNOWFLAKES.map((flake) => (
          <span
            key={flake.id}
            className={`catalog-snowflake ${flake.desktopOnly ? 'hidden sm:inline' : 'inline'}`}
            style={{
              left: flake.left,
              fontSize: `${flake.size}px`,
              opacity: flake.opacity,
              color: flake.color,
              filter: 'drop-shadow(0 1px 3px rgba(14, 116, 144, 0.35))',
              animationDuration: `${flake.duration}s`,
              animationDelay: `${flake.delay}s`,
              ['--snow-drift' as string]: flake.drift,
            }}
          >
            ❄
          </span>
        ))}
      </div>

      {/* Compact Single-Row Header: Search (left) | Christmas Logo (center) | Location & Cart (right) */}
      <header className="bg-white/95 backdrop-blur-md sticky top-0 z-30 border-b border-gray-100 shadow-[0_2px_12px_rgba(0,0,0,0.04)]">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
          <div className="h-14 sm:h-16 grid grid-cols-[1fr_auto_1fr] items-center gap-2">
            {/* Left: Search Toggle */}
            <div className="flex items-center gap-1 sm:gap-2">
              <button
                type="button"
                onClick={() => setIsSearchOpen((prev) => !prev)}
                className={`p-2 rounded-full active:scale-95 transition-all ${
                  isSearchOpen || searchQuery
                    ? 'text-[#18B5A0] bg-[#18B5A0]/10'
                    : 'text-gray-700 hover:text-[#18B5A0] hover:bg-gray-100/80'
                }`}
                aria-label="Buscar cosméticos"
              >
                <Search className="h-5 w-5 sm:h-6 sm:w-6" />
              </button>
            </div>

            {/* Center: Christmas Logo Medallion */}
            <div className="flex justify-center">
              <button
                type="button"
                onClick={handleReturnToHome}
                className="group relative flex items-center justify-center rounded-2xl p-[2px] bg-gradient-to-br from-white via-[#d9f7f2] to-amber-200/80 ring-1 ring-[#18B5A0]/25 shadow-[0_4px_14px_rgba(24,181,160,0.3)] hover:shadow-[0_6px_18px_rgba(24,181,160,0.42)] active:scale-95 transition-all duration-200"
                aria-label="Piel Divina LG - Volver al inicio"
              >
                <div className="relative h-11 w-11 sm:h-12 sm:w-12 rounded-[14px] overflow-hidden bg-[#18B5A0] logo-shimmer">
                  <img
                    src="/logo-navidad.jpeg"
                    alt="Piel Divina LG"
                    className="h-full w-full object-cover"
                    onError={(e) => {
                      e.currentTarget.src = '/logo_piel_divina.jpeg';
                    }}
                  />
                </div>
                <span
                  className="pointer-events-none absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full bg-amber-300 ring-2 ring-white shadow-sm opacity-90"
                  aria-hidden="true"
                />
              </button>
            </div>

            {/* Right: Location & Cart */}
            <div className="flex items-center justify-end gap-1 sm:gap-2">
              <button
                type="button"
                onClick={() => setIsLocationModalOpen(true)}
                className="p-2 rounded-full text-gray-700 hover:text-[#18B5A0] hover:bg-gray-100/80 active:scale-95 transition-all"
                aria-label="Ver ubicación y horarios"
              >
                <MapPin className="h-5 w-5 sm:h-6 sm:w-6" />
              </button>

              <button
                type="button"
                onClick={() => setIsCartOpen(true)}
                className="relative p-2 rounded-full text-gray-700 hover:text-[#18B5A0] hover:bg-gray-100/80 active:scale-95 transition-all"
                aria-label="Abrir carrito de compras"
              >
                <ShoppingBag className="h-5 w-5 sm:h-6 sm:w-6" />
                {cart.length > 0 && (
                  <span className="absolute top-0.5 right-0.5 bg-red-500 text-white text-[10px] font-bold min-w-[18px] h-[18px] px-1 rounded-full flex items-center justify-center ring-2 ring-white leading-none">
                    {cart.reduce((acc, item) => acc + item.quantity, 0)}
                  </span>
                )}
              </button>
            </div>
          </div>

          {/* Expandable Search Bar */}
          {isSearchOpen && (
            <div className="pb-3 pt-1 border-t border-gray-100">
              <div className="relative max-w-xl mx-auto">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
                  <Search className="h-4 w-4 text-gray-400" />
                </div>
                <input
                  ref={searchInputRef}
                  type="text"
                  placeholder="Buscar cosméticos o marcas..."
                  value={searchQuery}
                  onChange={handleSearchChange}
                  onFocus={() => {
                    if (searchQuery.trim() !== '') setShowSearchDropdown(true);
                  }}
                  onBlur={() => setTimeout(() => setShowSearchDropdown(false), 200)}
                  onKeyDown={handleSearchSubmit}
                  className="block w-full pl-10 pr-10 py-2 border border-gray-200 rounded-full bg-gray-50 text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-[#18B5A0]/40 focus:border-[#18B5A0] focus:bg-white text-sm transition-all"
                />
                <div className="absolute inset-y-0 right-0 pr-2.5 flex items-center gap-1">
                  {isRevalidating && (
                    <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-[#18B5A0]" />
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (searchQuery) {
                        setSearchQuery('');
                        setIsSearching(false);
                        setShowSearchDropdown(false);
                        searchInputRef.current?.focus();
                      } else {
                        setIsSearchOpen(false);
                      }
                    }}
                    className="p-1 rounded-full text-gray-400 hover:text-gray-600 hover:bg-gray-200/60 transition-colors"
                    aria-label="Cerrar búsqueda"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                {/* Search Dropdown */}
                {showSearchDropdown && dedupedProducts.length > 0 && searchQuery.trim() !== '' && (
                  <div className="absolute z-50 w-full mt-2 bg-white rounded-2xl shadow-xl border border-gray-100 overflow-hidden">
                    <ul className="max-h-64 overflow-y-auto">
                      {dedupedProducts.slice(0, 4).map((product) => (
                        <li
                          key={product.id}
                          className="flex items-center gap-3 p-2.5 hover:bg-gray-50 cursor-pointer border-b border-gray-50 last:border-0 transition-colors"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            handleSearchSelect(product);
                          }}
                        >
                          <div className="h-10 w-10 bg-gray-100 rounded-lg overflow-hidden flex items-center justify-center flex-shrink-0">
                            {product.image ? (
                              <img
                                src={product.image}
                                alt={product.name}
                                className="h-full w-full object-contain"
                              />
                            ) : (
                              <Package className="h-5 w-5 text-gray-400" />
                            )}
                          </div>
                          <div className="flex flex-col flex-1 overflow-hidden">
                            <span className="text-xs font-bold text-gray-900 truncate">
                              {product.name}
                            </span>
                            {product.brand && (
                              <span className="text-[10px] text-gray-500 uppercase font-semibold">
                                {product.brand}
                              </span>
                            )}
                          </div>
                          <span className="text-xs font-bold text-gray-900 flex-shrink-0">
                            Bs. {product.sellingPrice?.toFixed(2) || '0.00'}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </header>

      {/* Main Content */}
      <div className="flex-1 bg-[url('https://www.transparenttextures.com/patterns/cubes.png')] bg-opacity-5 relative z-10">
        <main className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-6">
          {!isPureState && (
            <div className="mb-4 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={handleReturnToHome}
                className="flex items-center gap-1.5 text-sm text-gray-600 hover:text-primary-600 font-semibold transition-colors"
              >
                <ArrowLeft className="w-4 h-4" />
                Volver al inicio
              </button>
              <span className="text-xs font-semibold text-gray-500 bg-white px-2.5 py-1 rounded-full border border-gray-200 truncate max-w-[60%]">
                {searchQuery ? `Resultados: "${searchQuery}"` : 'Todo el catálogo'}
              </span>
            </div>
          )}

          {errorMsg && (
            <div className="bg-red-50 border border-red-200 text-red-700 p-4 rounded-xl mb-4 text-sm">
              {errorMsg}
            </div>
          )}

          {isPureState ? (
            <div className="space-y-1">
              <ProductCarousel
                title="✨ Novedades"
                products={carouselData.newArrivals}
                onAddToCart={addToCart}
                onSelectProduct={setSelectedProduct}
                onViewAll={() => setIsViewingAllCatalog(true)}
              />
              <ProductCarousel
                title="🔥 Más Populares"
                products={carouselData.popular}
                onAddToCart={addToCart}
                onSelectProduct={setSelectedProduct}
                onViewAll={() => setIsViewingAllCatalog(true)}
              />
              {carouselData.brandCarousels.map((brandCarousel, idx) => (
                <ProductCarousel
                  key={idx}
                  title={`✨ Novedades en ${brandCarousel.name}`}
                  products={brandCarousel.products}
                  onAddToCart={addToCart}
                  onSelectProduct={setSelectedProduct}
                  onViewAll={() => {
                    setSearchQuery(brandCarousel.name);
                    setIsSearching(true);
                    setIsViewingAllCatalog(true);
                  }}
                />
              ))}
            </div>
          ) : (
            <>
              {visibleGridProducts.length > 0 ? (
                <>
                  {/* Option 1A Grid: 2 compact columns on mobile, bigger photo proportion */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5 sm:gap-4">
                    {visibleGridProducts.map((product) => {
                      const displayImage = product.image;
                      const displayPrice = product.sellingPrice;
                      const originalPrice = getEffectiveOriginalPrice(
                        displayPrice,
                        product.originalPrice
                      );
                      const displayCapacity = product.capacity;
                      const hasDiscount = Boolean(
                        originalPrice && originalPrice > displayPrice
                      );
                      const discountPercent =
                        hasDiscount && originalPrice
                          ? Math.round(((originalPrice - displayPrice) / originalPrice) * 100)
                          : 0;

                      return (
                        <div
                          key={product.id}
                          onClick={() => setSelectedProduct(product)}
                          className="bg-white rounded-2xl shadow-[0_3px_14px_rgb(0,0,0,0.05)] border border-gray-100 overflow-hidden hover:shadow-[0_10px_26px_rgba(24,181,160,0.13)] transition-all duration-300 group flex flex-col cursor-pointer"
                        >
                          {/* Image Container (Option 1A) */}
                          <div className="h-40 sm:h-52 bg-gradient-to-br from-white via-gray-50 to-gray-100/80 relative overflow-hidden flex items-center justify-center p-1.5 sm:p-2">
                            {displayImage ? (
                              <img
                                src={displayImage}
                                alt={product.name}
                                loading="lazy"
                                className="w-full h-full object-contain group-hover:scale-105 transition-transform duration-500 drop-shadow-md"
                              />
                            ) : (
                              <Package className="w-14 h-14 sm:w-16 sm:h-16 text-gray-200" />
                            )}
                            {product.gender && (
                              <span className="absolute top-1.5 left-1.5 bg-white/90 backdrop-blur-md text-[8px] sm:text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded-full text-primary-900 shadow-sm border border-gray-100">
                                {product.gender}
                              </span>
                            )}
                            {hasDiscount && (
                              <div className="absolute top-1.5 right-1.5 bg-red-500 text-white font-bold rounded-full w-8 h-8 sm:w-9 sm:h-9 flex flex-col items-center justify-center text-[8px] shadow-md transform rotate-12 z-10 leading-none">
                                <span className="text-[9px] sm:text-[10px]">
                                  {discountPercent}%
                                </span>
                                <span>OFF</span>
                              </div>
                            )}
                          </div>

                          {/* Compact Details (Option 1A) */}
                          <div className="p-2.5 sm:p-3 flex-1 flex flex-col">
                            <div>
                              {product.brand && (
                                <p className="text-[9px] sm:text-[10px] font-bold text-primary-600 uppercase tracking-wider mb-0.5 line-clamp-1">
                                  {product.brand}
                                </p>
                              )}
                              <h3 className="font-bold text-gray-900 text-xs sm:text-sm leading-snug line-clamp-2 min-h-[2rem] sm:min-h-[2.4rem]">
                                {product.name}
                              </h3>
                            </div>

                            {(displayCapacity || product.categoryType) && (
                              <div className="flex items-center gap-1 mt-1 mb-1.5 overflow-hidden">
                                {displayCapacity && (
                                  <span className="bg-gray-50 border border-gray-100 text-gray-600 text-[9px] px-1.5 py-0.5 rounded font-semibold whitespace-nowrap">
                                    {displayCapacity}
                                  </span>
                                )}
                                {product.categoryType && (
                                  <span className="hidden sm:inline-block bg-gray-50 border border-gray-100 text-gray-600 text-[9px] px-1.5 py-0.5 rounded font-semibold truncate">
                                    {product.categoryType}
                                  </span>
                                )}
                              </div>
                            )}

                            {/* Price and Quick Add Action */}
                            <div className="mt-auto pt-2 border-t border-gray-100 flex items-end justify-between gap-1.5">
                              <div className="flex flex-col min-w-0">
                                {hasDiscount && (
                                  <p className="text-[10px] text-red-500 line-through font-semibold leading-none mb-0.5">
                                    Bs. {(originalPrice || 0).toFixed(2)}
                                  </p>
                                )}
                                <p className="text-sm sm:text-base font-black text-gray-900 leading-none">
                                  Bs. {(displayPrice || 0).toFixed(2)}
                                </p>
                              </div>

                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  addToCart(product);
                                }}
                                className="bg-primary-600 text-white px-2.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-bold hover:bg-primary-700 active:scale-95 transition-all shadow-sm whitespace-nowrap flex-shrink-0"
                              >
                                Añadir
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {hasMoreGrid && (
                    <div className="mt-6 flex justify-center">
                      <button
                        type="button"
                        onClick={() => setVisibleCount((prev) => prev + PAGE_SIZE)}
                        className="bg-white border-2 border-gray-200 text-gray-700 hover:border-primary-600 hover:text-primary-600 font-bold py-2 px-6 rounded-full shadow-sm transition-all flex items-center gap-2 text-sm"
                      >
                        Cargar más
                      </button>
                    </div>
                  )}
                </>
              ) : (
                <div className="flex flex-col items-center justify-center py-14 bg-white rounded-3xl shadow-sm border border-gray-100">
                  <Filter className="w-12 h-12 text-gray-300 mb-3" />
                  <h2 className="text-lg font-bold text-gray-900 mb-1">
                    No se encontraron productos
                  </h2>
                  <p className="text-gray-500 text-sm">
                    Prueba ajustando tu búsqueda.
                  </p>
                </div>
              )}
            </>
          )}
        </main>
      </div>

      {/* Product Quick-View Bottom-Sheet (mobile) / Centered Modal (desktop) */}
      {selectedProduct && (
        <div
          className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="product-modal-title"
        >
          <div
            className="absolute inset-0 bg-black/55 backdrop-blur-[2px] transition-opacity"
            onClick={() => setSelectedProduct(null)}
          />
          <div className="sheet-enter relative z-10 w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
            {/* Mobile Drag Handle */}
            <div className="sm:hidden flex justify-center pt-2.5 pb-1 bg-white">
              <div className="w-10 h-1.5 rounded-full bg-gray-200" />
            </div>

            {/* Clear Close Button */}
            <button
              type="button"
              onClick={() => setSelectedProduct(null)}
              className="absolute top-3 right-3 sm:top-4 sm:right-4 z-20 bg-white/90 hover:bg-gray-100 text-gray-700 rounded-full p-2 shadow-md border border-gray-200/80 transition-colors"
              aria-label="Cerrar detalle del producto"
            >
              <X className="h-5 w-5" />
            </button>

            <div className="overflow-y-auto flex-1">
              {/* Large Product Photo */}
              <div className="h-64 sm:h-72 bg-gradient-to-br from-white via-gray-50 to-gray-100/80 relative flex items-center justify-center p-4">
                {selectedProduct.image ? (
                  <img
                    src={selectedProduct.image}
                    alt={selectedProduct.name}
                    className="w-full h-full object-contain drop-shadow-lg"
                  />
                ) : (
                  <Package className="w-24 h-24 text-gray-200" />
                )}

                {selectedProduct.gender && (
                  <span className="absolute top-3 left-3 bg-white/95 backdrop-blur-md text-[10px] font-black uppercase tracking-wider px-2.5 py-1 rounded-full text-primary-900 shadow-sm border border-gray-100">
                    {selectedProduct.gender}
                  </span>
                )}

                {modalHasDiscount && (
                  <div className="absolute bottom-3 right-3 bg-red-500 text-white font-bold rounded-full w-12 h-12 flex flex-col items-center justify-center text-[10px] shadow-lg transform rotate-6 leading-none">
                    <span className="text-xs">{modalDiscountPercent}%</span>
                    <span>OFF</span>
                  </div>
                )}
              </div>

              {/* Full Product Information */}
              <div className="p-5 sm:p-6 space-y-4">
                <div>
                  {selectedProduct.brand && (
                    <p className="text-xs font-bold text-primary-600 uppercase tracking-widest mb-1">
                      {selectedProduct.brand}
                    </p>
                  )}
                  <h2
                    id="product-modal-title"
                    className="text-lg sm:text-xl font-extrabold text-gray-900 leading-snug"
                  >
                    {selectedProduct.name}
                  </h2>
                </div>

                {/* Tags */}
                {(selectedProduct.capacity ||
                  selectedProduct.categoryType ||
                  selectedProduct.category) && (
                  <div className="flex flex-wrap gap-1.5">
                    {selectedProduct.capacity && (
                      <span className="bg-gray-100 text-gray-700 text-xs px-2.5 py-1 rounded-lg font-semibold">
                        {selectedProduct.capacity}
                      </span>
                    )}
                    {selectedProduct.categoryType && (
                      <span className="bg-[#18B5A0]/10 text-[#0f766e] text-xs px-2.5 py-1 rounded-lg font-semibold">
                        {selectedProduct.categoryType}
                      </span>
                    )}
                    {selectedProduct.category &&
                      selectedProduct.category !== selectedProduct.categoryType && (
                        <span className="bg-gray-100 text-gray-700 text-xs px-2.5 py-1 rounded-lg font-semibold">
                          {selectedProduct.category}
                        </span>
                      )}
                  </div>
                )}

                {/* Out-of-stock live alert */}
                {selectedProductOutOfStock && (
                  <div
                    role="alert"
                    className="bg-red-50 border border-red-200 text-red-700 rounded-xl px-3.5 py-2.5 text-xs sm:text-sm font-semibold"
                  >
                    Este producto se agotó y ya no está disponible.
                  </div>
                )}

                {/* Price & Quantity Stepper */}
                <div className="flex items-center justify-between gap-4 pt-3 border-t border-gray-100">
                  <div>
                    {modalHasDiscount && (
                      <p className="text-xs text-red-500 line-through font-semibold leading-none mb-1">
                        Bs. {(modalOriginalPrice || 0).toFixed(2)}
                      </p>
                    )}
                    <p className="text-2xl font-black text-gray-900 leading-none">
                      Bs. {(selectedProduct.sellingPrice || 0).toFixed(2)}
                    </p>
                  </div>

                  {!selectedProductOutOfStock && isSealedAvailable(selectedProduct) && (
                    <div className="flex items-center gap-2 bg-gray-100 rounded-xl p-1">
                      <button
                        type="button"
                        onClick={() => setModalQuantity((q) => Math.max(1, q - 1))}
                        className="w-8 h-8 rounded-lg bg-white text-gray-700 hover:text-primary-600 flex items-center justify-center shadow-sm active:scale-95 transition-all"
                        aria-label="Disminuir cantidad"
                      >
                        <Minus className="h-4 w-4" />
                      </button>
                      <span className="w-7 text-center text-sm font-extrabold text-gray-900">
                        {modalQuantity}
                      </span>
                      <button
                        type="button"
                        disabled={modalQuantity >= Number(selectedProduct.units || 1)}
                        onClick={() =>
                          setModalQuantity((q) =>
                            Math.min(Number(selectedProduct.units || 1), q + 1)
                          )
                        }
                        className="w-8 h-8 rounded-lg bg-white text-gray-700 hover:text-primary-600 flex items-center justify-center shadow-sm active:scale-95 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                        aria-label="Aumentar cantidad"
                      >
                        <Plus className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </div>

                {/* Actions */}
                <div className="flex flex-col gap-2 pt-1">
                  {selectedProductOutOfStock || !isSealedAvailable(selectedProduct) ? (
                    <button
                      type="button"
                      disabled
                      className="w-full bg-gray-300 text-gray-600 py-3.5 px-4 rounded-xl font-bold text-sm sm:text-base cursor-not-allowed flex items-center justify-center gap-2"
                    >
                      Producto agotado
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        addToCart(selectedProduct, modalQuantity);
                        setSelectedProduct(null);
                      }}
                      className="w-full bg-primary-600 hover:bg-primary-700 active:scale-[0.99] text-white py-3.5 px-4 rounded-xl font-bold text-sm sm:text-base shadow-md transition-all flex items-center justify-center gap-2"
                    >
                      <ShoppingBag className="h-5 w-5" />
                      Añadir al carrito
                      {modalQuantity > 1 && (
                        <span className="opacity-90">
                          · Bs. {((selectedProduct.sellingPrice || 0) * modalQuantity).toFixed(2)}
                        </span>
                      )}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setSelectedProduct(null)}
                    className="w-full bg-gray-100 hover:bg-gray-200/80 text-gray-700 py-2.5 px-4 rounded-xl font-semibold text-sm transition-colors"
                  >
                    Volver al catálogo
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Cart Sidebar */}
      {isCartOpen && (
        <div className="fixed inset-0 z-[60] overflow-hidden">
          <div
            className="absolute inset-0 bg-black bg-opacity-50 transition-opacity"
            onClick={() => setIsCartOpen(false)}
          />
          <div className="fixed inset-y-0 right-0 max-w-sm w-full flex">
            <div className="w-full h-full bg-white shadow-xl flex flex-col">
              <div className="px-4 py-5 border-b border-gray-200 flex items-center justify-between bg-gray-50">
                <h2 className="text-lg font-bold text-gray-900 flex items-center gap-2">
                  <ShoppingBag className="h-5 w-5" />
                  Tu Carrito
                </h2>
                <button
                  type="button"
                  onClick={() => setIsCartOpen(false)}
                  className="text-gray-400 hover:text-gray-500"
                >
                  <X className="h-6 w-6" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-4">
                {cart.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-gray-500 space-y-4">
                    <ShoppingBag className="h-12 w-12 opacity-20" />
                    <p>Tu carrito está vacío</p>
                  </div>
                ) : (
                  <ul className="space-y-4">
                    {cartAvailability.map(({ item, availability }) => {
                      const displayImage = item.product.image;
                      const displayPrice = item.product.sellingPrice;
                      const isOutOfStock = availability.status === 'out_of_stock';
                      const isInsufficient = availability.status === 'insufficient_stock';

                      return (
                        <li
                          key={item.product.id}
                          className={`flex gap-4 border-b border-gray-100 pb-4 ${
                            isOutOfStock ? 'opacity-75' : ''
                          }`}
                        >
                          <div className="h-16 w-16 bg-gray-50 rounded-lg overflow-hidden flex-shrink-0 flex items-center justify-center">
                            {displayImage ? (
                              <img
                                src={displayImage}
                                alt={item.product.name}
                                className="h-full w-full object-contain"
                              />
                            ) : (
                              <Package className="h-8 w-8 text-gray-300" />
                            )}
                          </div>
                          <div className="flex-1 flex flex-col">
                            <h3 className="text-sm font-bold text-gray-900 line-clamp-1">
                              {item.product.name}
                            </h3>
                            <p className="text-xs text-gray-500">{item.product.brand}</p>
                            {isOutOfStock && (
                              <p className="text-[11px] font-bold text-red-600 mt-1">
                                Agotado — retíralo del carrito
                              </p>
                            )}
                            {isInsufficient && (
                              <p className="text-[11px] font-bold text-amber-700 mt-1">
                                Solo quedan {availability.availableSealed} disponibles
                              </p>
                            )}
                            <div className="flex items-center justify-between mt-auto pt-2">
                              <span className="font-bold text-gray-900">
                                Bs. {(displayPrice || 0).toFixed(2)}
                              </span>
                              <div className="flex items-center gap-2 bg-gray-50 rounded-lg px-2 py-1">
                                <button
                                  type="button"
                                  onClick={() => updateQuantity(item.product.id, -1)}
                                  className="text-gray-500 hover:text-gray-700"
                                  aria-label={`Disminuir ${item.product.name}`}
                                >
                                  <Minus className="h-3 w-3" />
                                </button>
                                <span className="text-xs font-bold w-4 text-center">
                                  {item.quantity}
                                </span>
                                <button
                                  type="button"
                                  disabled={
                                    isOutOfStock ||
                                    item.quantity >= availability.availableSealed
                                  }
                                  onClick={() => updateQuantity(item.product.id, 1)}
                                  className="text-gray-500 hover:text-gray-700 disabled:opacity-30 disabled:cursor-not-allowed"
                                  aria-label={`Aumentar ${item.product.name}`}
                                >
                                  <Plus className="h-3 w-3" />
                                </button>
                              </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => removeFromCart(item.product.id)}
                            className="text-gray-400 hover:text-red-500 flex-shrink-0"
                            aria-label={`Eliminar ${item.product.name} del carrito`}
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              <div className="border-t border-gray-200 p-4 bg-gray-50">
                {hasCartAvailabilityIssues && (
                  <div
                    role="alert"
                    className="mb-3 rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs font-semibold text-red-700"
                  >
                    Algunos productos del carrito se agotaron o cambiaron de stock. Ajusta o retira los ítems marcados para continuar.
                  </div>
                )}
                <div className="flex justify-between text-base font-bold text-gray-900 mb-4">
                  <p>Total</p>
                  <p>Bs. {cartTotal.toFixed(2)}</p>
                </div>
                <button
                  type="button"
                  onClick={handleCheckout}
                  disabled={
                    cart.length === 0 || hasCartAvailabilityIssues || isValidatingCheckout
                  }
                  className="w-full bg-[#25D366] hover:bg-[#1DA851] text-white flex items-center justify-center gap-2 py-3 px-4 rounded-xl font-bold transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    width="20"
                    height="20"
                    fill="currentColor"
                    viewBox="0 0 16 16"
                  >
                    <path d="M13.601 2.326A7.854 7.854 0 0 0 7.994 0C3.627 0 .068 3.558.064 7.926c0 1.399.366 2.76 1.057 3.965L0 16l4.204-1.102a7.933 7.933 0 0 0 3.79.965h.004c4.368 0 7.926-3.558 7.93-7.93A7.898 7.898 0 0 0 13.6 2.326zM7.994 14.521a6.573 6.573 0 0 1-3.356-.92l-.24-.144-2.494.654.666-2.433-.156-.251a6.56 6.56 0 0 1-1.007-3.505c0-3.626 2.957-6.584 6.591-6.584a6.56 6.56 0 0 1 4.66 1.931 6.557 6.557 0 0 1 1.928 4.66c-.004 3.639-2.961 6.592-6.592 6.592zm3.615-4.934c-.197-.099-1.17-.578-1.353-.646-.182-.065-.315-.099-.445.099-.133.197-.513.646-.627.775-.114.133-.232.148-.43.05-.197-.1-.836-.308-1.592-.985-.59-.525-.985-1.175-1.103-1.372-.114-.198-.011-.304.088-.403.087-.088.197-.232.296-.346.1-.114.133-.198.198-.33.065-.134.034-.248-.015-.347-.05-.099-.445-1.076-.612-1.47-.16-.389-.323-.335-.445-.34-.114-.007-.247-.007-.38-.007a.729.729 0 0 0-.529.247c-.182.198-.691.677-.691 1.654 0 .977.71 1.916.81 2.049.098.133 1.394 2.132 3.383 2.992.47.205.84.326 1.129.418.475.152.904.129 1.246.08.38-.058 1.171-.48 1.338-.943.164-.464.164-.86.114-.943-.049-.084-.182-.133-.38-.232z" />
                  </svg>
                  {isValidatingCheckout ? 'Verificando stock...' : 'Pedir por WhatsApp'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Location Modal */}
      {isLocationModalOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-black bg-opacity-60 backdrop-blur-sm transition-opacity"
            onClick={() => setIsLocationModalOpen(false)}
          />
          <div className="bg-white rounded-3xl shadow-2xl overflow-hidden w-full max-w-md relative z-10 animate-in fade-in zoom-in duration-300">
            <button
              type="button"
              onClick={() => setIsLocationModalOpen(false)}
              className="absolute top-4 right-4 bg-black/50 hover:bg-black text-white rounded-full p-2 transition-colors z-10 backdrop-blur-md"
            >
              <X className="h-5 w-5" />
            </button>

            <div className="w-full h-64 sm:h-72 bg-gray-100 relative">
              <img
                src="/store2.jpeg"
                alt="Tienda Piel Divina"
                className="w-full h-full object-cover"
                onError={(e) => {
                  e.currentTarget.style.display = 'none';
                }}
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent flex items-end">
                <div className="p-6">
                  <h3 className="text-2xl font-bold text-white mb-1">Piel Divina LG</h3>
                  <p className="text-gray-200 text-sm flex items-center gap-2">
                    <MapPin className="h-4 w-4" />
                    Encuéntranos aquí
                  </p>
                </div>
              </div>
            </div>

            <div className="p-6 space-y-5">
              <div className="flex items-start gap-4 p-4 bg-gray-50 rounded-2xl border border-gray-100">
                <div className="bg-green-100 text-green-600 p-2.5 rounded-xl flex-shrink-0">
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    width="24"
                    height="24"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <circle cx="12" cy="12" r="10" />
                    <polyline points="12 6 12 12 16 14" />
                  </svg>
                </div>
                <div>
                  <h4 className="font-bold text-gray-900 text-sm uppercase tracking-wider mb-1">
                    Horarios de Atención
                  </h4>
                  <p className="text-gray-600 font-medium text-base">
                    Lunes a sábado
                    <br />
                    9:30 a 19:30
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-4 p-4 bg-gray-50 rounded-2xl border border-gray-100">
                <div className="bg-blue-100 text-blue-600 p-2.5 rounded-xl flex-shrink-0">
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    width="24"
                    height="24"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
                  </svg>
                </div>
                <div>
                  <h4 className="font-bold text-gray-900 text-sm uppercase tracking-wider mb-1">
                    Contacto
                  </h4>
                  <p className="text-gray-600 font-medium text-base">+591 64923445</p>
                </div>
              </div>

              <a
                href={MAPS_LINK}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full bg-primary-600 hover:bg-primary-700 text-white flex items-center justify-center gap-2 py-4 px-4 rounded-xl font-bold transition-colors text-lg mt-2 shadow-md"
              >
                <MapPin className="h-5 w-5" />
                Abrir en Google Maps
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Catalog;
