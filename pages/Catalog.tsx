import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { Package, ShoppingBag, Filter, Search, MapPin, X, Plus, Minus, ArrowLeft, Menu, Home, ChevronRight } from 'lucide-react';
import { getPublicInventoryItems, getAllPublicInventoryItems, getCatalogConfig, PaginatedResult } from '../services/db';
import { normalizeText } from '../utils/textUtils';
import { getEffectiveOriginalPrice, getEnabledDecants } from '../utils/pricing';
import ProductCarousel from '../components/ProductCarousel';
import { QueryDocumentSnapshot, DocumentData } from 'firebase/firestore';
import { useToast } from '../context/ToastContext';

const WHATSAPP_NUMBER = "59164923445";
const TABS = ['Todos', 'Varón', 'Mujer', 'Unisex', 'Todo tipo de piel', 'Piel Grasa', 'Piel Seca', 'Piel Mixta', 'Piel Sensible', 'Piel con manchas'];
const MAPS_LINK = "https://maps.app.goo.gl/8PiqjrSL9DDWsgan8?g_st=ac";

// Deterministic lightweight snowflakes (22 total, GPU-only CSS animation)
const SNOWFLAKES = [
  { id: 1, left: '3%', size: 10, opacity: 0.45, duration: 14, delay: -2, drift: '18px' },
  { id: 2, left: '8%', size: 13, opacity: 0.35, duration: 18, delay: -7, drift: '-14px' },
  { id: 3, left: '13%', size: 9, opacity: 0.5, duration: 12, delay: -4, drift: '12px' },
  { id: 4, left: '18%', size: 12, opacity: 0.3, duration: 20, delay: -11, drift: '-20px' },
  { id: 5, left: '23%', size: 8, opacity: 0.45, duration: 15, delay: -1, drift: '16px' },
  { id: 6, left: '28%', size: 14, opacity: 0.32, duration: 19, delay: -9, drift: '-12px' },
  { id: 7, left: '33%', size: 10, opacity: 0.4, duration: 13, delay: -5, drift: '15px' },
  { id: 8, left: '38%', size: 11, opacity: 0.35, duration: 17, delay: -14, drift: '-18px' },
  { id: 9, left: '43%', size: 9, opacity: 0.48, duration: 14, delay: -3, drift: '10px' },
  { id: 10, left: '48%', size: 13, opacity: 0.3, duration: 21, delay: -8, drift: '-16px' },
  { id: 11, left: '53%', size: 8, opacity: 0.42, duration: 15, delay: -12, drift: '20px' },
  { id: 12, left: '58%', size: 12, opacity: 0.36, duration: 16, delay: -6, drift: '-14px' },
  { id: 13, left: '63%', size: 10, opacity: 0.44, duration: 13, delay: -10, drift: '14px' },
  { id: 14, left: '68%', size: 14, opacity: 0.28, duration: 22, delay: -2, drift: '-18px' },
  { id: 15, left: '73%', size: 9, opacity: 0.46, duration: 14, delay: -13, drift: '12px' },
  { id: 16, left: '78%', size: 11, opacity: 0.34, duration: 18, delay: -5, drift: '-15px' },
  { id: 17, left: '83%', size: 8, opacity: 0.45, duration: 15, delay: -9, drift: '17px' },
  { id: 18, left: '88%', size: 13, opacity: 0.32, duration: 19, delay: -4, drift: '-12px' },
  { id: 19, left: '93%', size: 10, opacity: 0.42, duration: 13, delay: -11, drift: '14px' },
  { id: 20, left: '97%', size: 11, opacity: 0.36, duration: 17, delay: -6, drift: '-16px' },
  { id: 21, left: '26%', size: 9, opacity: 0.38, duration: 16, delay: -15, drift: '12px' },
  { id: 22, left: '71%', size: 10, opacity: 0.38, duration: 16, delay: -1, drift: '-14px' },
];

// Cart Item type
interface CartItem {
  product: any;
  quantity: number;
}

const Catalog = () => {
  const [rawProducts, setRawProducts] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Global search
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [allProducts, setAllProducts] = useState<any[]>([]);

  // Server Pagination state
  const [lastDoc, setLastDoc] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMore, setHasMore] = useState(true);
  const [activeTab, setActiveTab] = useState('Todos');

  // Pure State / Grid View
  const [isViewingAllCatalog, setIsViewingAllCatalog] = useState(false);
  const [featuredBrands, setFeaturedBrands] = useState<string[]>([]);
  const isPureState = !searchQuery && activeTab === 'Todos' && !isViewingAllCatalog;

  // Search Dropdown & Header UI state
  const [showSearchDropdown, setShowSearchDropdown] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Cart state
  const [cart, setCart] = useState<CartItem[]>([]);
  const [isCartOpen, setIsCartOpen] = useState(false);

  const { showToast } = useToast();

  // Location Modal state
  const [isLocationModalOpen, setIsLocationModalOpen] = useState(false);

  useEffect(() => {
    if (isSearchOpen) {
      const timer = setTimeout(() => {
        searchInputRef.current?.focus();
      }, 60);
      return () => clearTimeout(timer);
    }
  }, [isSearchOpen]);

  useEffect(() => {
    const fetchConfig = async () => {
      try {
        const config = await getCatalogConfig();
        if (config.featuredBrands) {
          setFeaturedBrands(config.featuredBrands);
        }
      } catch (e) {
        console.error("Could not fetch catalog config", e);
      }
    };
    fetchConfig();
  }, []);

  const fetchCatalog = useCallback(async (reset: boolean = false) => {
    try {
      if (reset) {
        setIsLoading(true);
        setRawProducts([]);
        setHasMore(true);
      } else {
        setIsLoadingMore(true);
      }

      const currentLastDoc = reset ? null : lastDoc;
      const result: PaginatedResult = await getPublicInventoryItems(currentLastDoc, activeTab);

      setRawProducts(prev => reset ? result.items : [...prev, ...result.items]);
      setLastDoc(result.lastDoc);
      setHasMore(result.items.length === 12); // if it returns less than limit, there are no more
      setErrorMsg(null);
    } catch (error: any) {
      console.error("Error loading public catalog:", error);
      const errorStr = String(error.message || error);
      if (errorStr.includes("index") || errorStr.includes("https://console.firebase.google.com")) {
         setErrorMsg("Falta un índice en la base de datos para esta búsqueda. " + errorStr);
      } else {
         setErrorMsg(errorStr || "Error al conectar con la base de datos.");
      }
    } finally {
      setIsLoading(false);
      setIsLoadingMore(false);
    }
  }, [activeTab, lastDoc]);

  // Initial load and tab change
  useEffect(() => {
    fetchCatalog(true);
  }, [activeTab]);

  // Lazy load all products for global search only when needed
  const [isGlobalLoading, setIsGlobalLoading] = useState(false);

  const loadAllProducts = async () => {
    if (allProducts.length === 0 && !isGlobalLoading) {
      try {
        setIsGlobalLoading(true);
        const items = await getAllPublicInventoryItems();
        setAllProducts(items);
      } catch (err) {
        console.error("Error loading all items for search:", err);
      } finally {
        setIsGlobalLoading(false);
      }
    }
  };

  useEffect(() => {
    if (isSearching && allProducts.length === 0) {
      loadAllProducts();
    }
    if (isPureState && allProducts.length === 0) {
      // Need all products for the carousels to be populated correctly if they are rendered
      loadAllProducts();
    }
  }, [isSearching, isPureState, allProducts.length]);

  const handleLoadMore = () => {
    if (!isLoadingMore && hasMore && !isSearching) {
      fetchCatalog(false);
    }
  };

  // Dedup logic (name + brand + capacity)
  const dedupedProducts = useMemo(() => {
    // If we haven't finished loading all products yet, fallback to what we have so far
    const source = isSearching && allProducts.length > 0 ? allProducts : rawProducts;

    const filtered = isSearching && searchQuery.trim() !== ''
      ? source.filter(p => {
          const searchNorm = normalizeText(searchQuery);
          return normalizeText(p.name).includes(searchNorm) ||
                 normalizeText(p.brand).includes(searchNorm) ||
                 normalizeText(p.categoryType).includes(searchNorm);
        })
      : source;

    const seen = new Set();
    const result = [];
    for (const p of filtered) {
      const key = `${p.name}-${p.brand}-${p.capacity}`;
      if (!seen.has(key)) {
        seen.add(key);
        result.push(p);
      }
    }
    return result;
  }, [rawProducts, allProducts, searchQuery, isSearching]);

  // Handle Search Input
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
    setSearchQuery(product.name);
    setShowSearchDropdown(false);
    setIsSearching(true);
    setIsViewingAllCatalog(true);
  };

  const handleSearchSubmit = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      setShowSearchDropdown(false);
      if (searchQuery.trim() !== '') {
        setIsSearching(true);
        setIsViewingAllCatalog(true);
      }
    }
  };

  // Filter for carousels
  const carouselData = useMemo(() => {
    if (!isPureState || allProducts.length === 0) return { newArrivals: [], popular: [], brandCarousels: [] };

    // Novedades: Sort by ID or creation logic (since no date, reverse array or sort by ID descending)
    const newArrivals = [...allProducts].reverse().slice(0, 10);

    // Más Populares: Random slice or just slice from middle
    const popular = [...allProducts].sort(() => 0.5 - Math.random()).slice(0, 10);

    // Generate carousels based on configured featuredBrands
    const brandCarousels = featuredBrands.map(brandName => {
       const products = allProducts.filter(p => p.brand?.toLowerCase() === brandName.toLowerCase()).slice(0, 10);
       return { name: brandName, products };
    }).filter(c => c.products.length > 0);

    return {
      newArrivals,
      popular,
      brandCarousels
    };
  }, [isPureState, allProducts, featuredBrands]);

  const handleReturnToHome = () => {
    setSearchQuery('');
    setIsSearching(false);
    setShowSearchDropdown(false);
    setIsSearchOpen(false);
    setActiveTab('Todos');
    setIsViewingAllCatalog(false);
    setIsMenuOpen(false);
  };

  const handleSelectCategory = (tab: string) => {
    setSearchQuery('');
    setIsSearching(false);
    setShowSearchDropdown(false);
    setActiveTab(tab);
    setIsViewingAllCatalog(tab !== 'Todos');
    setIsMenuOpen(false);
  };

  // Cart Functions
  const addToCart = (product: any) => {
    setCart(prev => {
      const existing = prev.find(item => item.product.id === product.id);
      if (existing) {
        return prev.map(item => item.product.id === product.id ? { ...item, quantity: item.quantity + 1 } : item);
      }
      return [...prev, { product, quantity: 1 }];
    });
    showToast(`${product.name} agregado al carrito`, 'success');
  };

  const removeFromCart = (productId: string) => {
    setCart(prev => prev.filter(item => item.product.id !== productId));
  };

  const updateQuantity = (productId: string, delta: number) => {
    setCart(prev => prev.map(item => {
      if (item.product.id === productId) {
        const newQ = item.quantity + delta;
        return { ...item, quantity: newQ > 0 ? newQ : 1 };
      }
      return item;
    }));
  };

  const cartTotal = cart.reduce((total, item) => {
    const price = item.product.sellingPrice;
    return total + (price || 0) * item.quantity;
  }, 0);

  const handleCheckout = () => {
    if (cart.length === 0) return;

    let message = `¡Hola! Me gustaría hacer un pedido:\n\n`;
    cart.forEach(item => {
      const { product, quantity } = item;
      const price = product.sellingPrice;
      message += `- ${quantity}x ${product.name} ${product.brand ? `(${product.brand})` : ''} - Bs. ${(price || 0).toFixed(2)}\n`;
    });
    message += `\nTotal: Bs. ${cartTotal.toFixed(2)}`;

    const encoded = encodeURIComponent(message);
    window.open(`https://wa.me/${WHATSAPP_NUMBER}?text=${encoded}`, '_blank');
  };

  if (isLoading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center flex-col gap-4">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-teal-600"></div>
        <p className="text-gray-500 font-medium">Cargando catálogo...</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col font-sans relative">
      {/* Subtle Christmas Snowfall Overlay (GPU-only, non-interactive) */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden z-20" aria-hidden="true">
        {SNOWFLAKES.map((flake) => (
          <span
            key={flake.id}
            className="catalog-snowflake text-[#18B5A0]/40 drop-shadow-[0_1px_2px_rgba(255,255,255,0.9)]"
            style={{
              left: flake.left,
              fontSize: `${flake.size}px`,
              opacity: flake.opacity,
              animationDuration: `${flake.duration}s`,
              animationDelay: `${flake.delay}s`,
              ['--snow-drift' as string]: flake.drift,
            }}
          >
            ❄
          </span>
        ))}
      </div>

      {/* Compact Single-Row Header (1A + 2A + U1) */}
      <header className="bg-white/95 backdrop-blur-md sticky top-0 z-30 border-b border-gray-100 shadow-[0_2px_12px_rgba(0,0,0,0.04)]">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
          <div className="h-14 sm:h-16 grid grid-cols-[1fr_auto_1fr] items-center gap-2">
            {/* Left: Categories Menu & Search Toggle */}
            <div className="flex items-center gap-1 sm:gap-2">
              <button
                onClick={() => setIsMenuOpen(true)}
                className="relative p-2 rounded-full text-gray-700 hover:text-[#18B5A0] hover:bg-gray-100/80 active:scale-95 transition-all"
                aria-label="Abrir menú de categorías"
              >
                <Menu className="h-5 w-5 sm:h-6 sm:w-6" />
                {activeTab !== 'Todos' && (
                  <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-[#18B5A0] ring-2 ring-white" />
                )}
              </button>

              <button
                onClick={() => {
                  const next = !isSearchOpen;
                  setIsSearchOpen(next);
                  if (next) loadAllProducts();
                }}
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

            {/* Center: Christmas Logo Medallion (2A + Shimmer Sweep) */}
            <div className="flex justify-center">
              <button
                onClick={handleReturnToHome}
                className="group relative flex items-center justify-center rounded-2xl p-[2px] bg-gradient-to-br from-white via-[#d9f7f2] to-amber-200/80 ring-1 ring-[#18B5A0]/25 shadow-[0_4px_14px_rgba(24,181,160,0.3)] hover:shadow-[0_6px_18px_rgba(24,181,160,0.42)] active:scale-95 transition-all duration-200"
                aria-label="Piel Divina LG - Volver al inicio"
              >
                <div className="relative h-11 w-11 sm:h-12 sm:w-12 rounded-[14px] overflow-hidden bg-[#18B5A0] logo-shimmer">
                  <img
                    src="/logo-navidad.jpeg"
                    alt="Piel Divina LG"
                    className="h-full w-full object-cover"
                    onError={(e) => { e.currentTarget.src = '/logo_piel_divina.jpeg'; }}
                  />
                </div>
                <span
                  className="pointer-events-none absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full bg-amber-300 ring-2 ring-white shadow-sm opacity-90"
                  aria-hidden="true"
                />
              </button>
            </div>

            {/* Right: Location (U1) & Cart */}
            <div className="flex items-center justify-end gap-1 sm:gap-2">
              <button
                onClick={() => setIsLocationModalOpen(true)}
                className="p-2 rounded-full text-gray-700 hover:text-[#18B5A0] hover:bg-gray-100/80 active:scale-95 transition-all"
                aria-label="Ver ubicación y horarios"
              >
                <MapPin className="h-5 w-5 sm:h-6 sm:w-6" />
              </button>

              <button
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
                  placeholder="Buscar cosméticos, marcas o tipo de piel..."
                  value={searchQuery}
                  onChange={handleSearchChange}
                  onFocus={() => {
                    loadAllProducts();
                    if (searchQuery.trim() !== '') setShowSearchDropdown(true);
                  }}
                  onBlur={() => setTimeout(() => setShowSearchDropdown(false), 200)}
                  onKeyDown={handleSearchSubmit}
                  className="block w-full pl-10 pr-10 py-2 border border-gray-200 rounded-full bg-gray-50 text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-[#18B5A0]/40 focus:border-[#18B5A0] focus:bg-white text-sm transition-all"
                />
                <div className="absolute inset-y-0 right-0 pr-2.5 flex items-center gap-1">
                  {isGlobalLoading && (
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
                            setIsSearchOpen(false);
                          }}
                        >
                          <div className="h-10 w-10 bg-gray-100 rounded-lg overflow-hidden flex items-center justify-center flex-shrink-0">
                            {product.image ? (
                              <img src={product.image} alt={product.name} className="h-full w-full object-contain" />
                            ) : (
                              <Package className="h-5 w-5 text-gray-400" />
                            )}
                          </div>
                          <div className="flex flex-col flex-1 overflow-hidden">
                            <span className="text-xs font-bold text-gray-900 truncate">{product.name}</span>
                            {product.brand && (
                              <span className="text-[10px] text-gray-500 uppercase font-semibold">{product.brand}</span>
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
                onClick={handleReturnToHome}
                className="flex items-center gap-1.5 text-sm text-gray-600 hover:text-primary-600 font-semibold transition-colors"
              >
                <ArrowLeft className="w-4 h-4" />
                Volver al inicio
              </button>
              <span className="text-xs font-semibold text-gray-500 bg-white px-2.5 py-1 rounded-full border border-gray-200 truncate max-w-[60%]">
                {searchQuery ? `Resultados: "${searchQuery}"` : activeTab === 'Todos' ? 'Todo el catálogo' : activeTab}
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
                onViewAll={() => setIsViewingAllCatalog(true)}
              />
              <ProductCarousel
                title="🔥 Más Populares"
                products={carouselData.popular}
                onAddToCart={addToCart}
                onViewAll={() => setIsViewingAllCatalog(true)}
              />
              {carouselData.brandCarousels.map((brandCarousel, idx) => (
                <ProductCarousel
                  key={idx}
                  title={`✨ Novedades en ${brandCarousel.name}`}
                  products={brandCarousel.products}
                  onAddToCart={addToCart}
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
            {dedupedProducts.length > 0 ? (
              <>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5 sm:gap-4">
                {dedupedProducts.map(product => {
                  const displayImage = product.image;
                  const displayPrice = product.sellingPrice;
                  const originalPrice = getEffectiveOriginalPrice(displayPrice, product.originalPrice);
                  const displayCapacity = product.capacity;
                  const hasDiscount = Boolean(originalPrice && originalPrice > displayPrice);
                  const discountPercent = hasDiscount && originalPrice ? Math.round(((originalPrice - displayPrice) / originalPrice) * 100) : 0;
                  const enabledDecants = getEnabledDecants(product).filter((d) => d.price > 0);

                  return (
                    <div key={product.id} className="bg-white rounded-2xl shadow-[0_2px_12px_rgb(0,0,0,0.04)] border border-gray-100 overflow-hidden hover:shadow-[0_8px_24px_rgba(24,181,160,0.12)] transition-all duration-300 group flex flex-col">
                    {/* Image Container */}
                    <div className="h-28 sm:h-40 bg-gradient-to-br from-gray-50 to-gray-100 relative overflow-hidden flex items-center justify-center p-2.5 sm:p-3 cursor-pointer" onClick={() => addToCart(product)}>
                      {displayImage ? (
                        <img
                          src={displayImage}
                          alt={product.name}
                          loading="lazy"
                          className="w-full h-full object-contain group-hover:scale-105 transition-transform duration-500 drop-shadow-md"
                        />
                      ) : (
                        <Package className="w-12 h-12 sm:w-16 sm:h-16 text-gray-200" />
                      )}
                      {product.gender && (
                        <span className="absolute top-1.5 left-1.5 bg-white/90 backdrop-blur-md text-[8px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded-full text-primary-900 shadow-sm border border-gray-100">
                          {product.gender}
                        </span>
                      )}
                      {hasDiscount && (
                        <div className="absolute top-1.5 right-1.5 bg-red-500 text-white font-bold rounded-full w-8 h-8 sm:w-9 sm:h-9 flex flex-col items-center justify-center text-[8px] shadow-md transform rotate-12 z-10 leading-none">
                          <span className="text-[9px] sm:text-[10px]">{discountPercent}%</span>
                          <span>OFF</span>
                        </div>
                      )}
                    </div>

                    {/* Details */}
                    <div className="p-2.5 sm:p-3 flex-1 flex flex-col">
                      <div>
                        {product.brand && (
                          <p className="text-[9px] font-bold text-primary-600 uppercase tracking-wider mb-0.5 line-clamp-1">
                            {product.brand}
                          </p>
                        )}
                        <h3 className="font-bold text-gray-900 text-xs sm:text-sm leading-snug line-clamp-2 min-h-[2rem] sm:min-h-[2.4rem]">
                          {product.name}
                        </h3>
                      </div>

                      {(displayCapacity || product.categoryType) && (
                        <div className="flex flex-wrap gap-1 mt-1 mb-2">
                          {displayCapacity && (
                            <span className="bg-gray-50 border border-gray-100 text-gray-600 text-[9px] px-1.5 py-0.5 rounded font-semibold">
                              {displayCapacity}
                            </span>
                          )}
                          {product.categoryType && (
                            <span className="bg-gray-50 border border-gray-100 text-gray-600 text-[9px] px-1.5 py-0.5 rounded font-semibold truncate max-w-[110px]">
                              {product.categoryType}
                            </span>
                          )}
                        </div>
                      )}

                      {enabledDecants.length > 0 && (
                        <div className="flex flex-wrap gap-1 mb-3">
                          {enabledDecants.map((decant) => (
                            <span
                              key={decant.size}
                              className="bg-purple-50 border border-purple-100 text-purple-700 text-[10px] px-2 py-0.5 rounded-full font-semibold"
                            >
                              {decant.size} · Bs. {decant.price}
                            </span>
                          ))}
                        </div>
                      )}

                      {/* Price and Action */}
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
                          onClick={() => addToCart(product)}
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

            {hasMore && !isSearching && (
              <div className="mt-6 flex justify-center">
                <button
                  onClick={handleLoadMore}
                  disabled={isLoadingMore}
                  className="bg-white border-2 border-gray-200 text-gray-700 hover:border-primary-600 hover:text-primary-600 font-bold py-2 px-6 rounded-full shadow-sm transition-all disabled:opacity-50 flex items-center gap-2 text-sm"
                >
                  {isLoadingMore ? 'Cargando...' : 'Cargar más'}
                </button>
              </div>
            )}
              </>
            ) : (
              <div className="flex flex-col items-center justify-center py-14 bg-white rounded-3xl shadow-sm border border-gray-100">
                <Filter className="w-12 h-12 text-gray-300 mb-3" />
                <h2 className="text-lg font-bold text-gray-900 mb-1">No se encontraron productos</h2>
                <p className="text-gray-500 text-sm">Prueba ajustando tu búsqueda o categoría.</p>
              </div>
            )}
            </>
          )}
        </main>
      </div>

      {/* Categories Drawer (Left Sidebar) */}
      {isMenuOpen && (
        <div className="fixed inset-0 z-[60] overflow-hidden">
          <div
            className="absolute inset-0 bg-black/50 backdrop-blur-[2px] transition-opacity"
            onClick={() => setIsMenuOpen(false)}
          />
          <div className="fixed inset-y-0 left-0 max-w-xs w-[82vw] sm:w-80 flex">
            <div className="w-full h-full bg-white shadow-2xl flex flex-col">
              <div className="px-4 py-3.5 border-b border-gray-100 flex items-center justify-between bg-gray-50/80">
                <div className="flex items-center gap-2.5">
                  <div className="h-9 w-9 rounded-xl overflow-hidden bg-[#18B5A0] ring-1 ring-[#18B5A0]/30 shadow-sm flex-shrink-0">
                    <img
                      src="/logo-navidad.jpeg"
                      alt="Piel Divina LG"
                      className="h-full w-full object-cover"
                    />
                  </div>
                  <div>
                    <h2 className="text-sm font-extrabold text-gray-900 leading-tight">Piel Divina LG</h2>
                    <p className="text-[10px] font-semibold text-[#18B5A0] uppercase tracking-wider">Catálogo Navideño</p>
                  </div>
                </div>
                <button
                  onClick={() => setIsMenuOpen(false)}
                  className="p-1.5 rounded-full text-gray-400 hover:text-gray-600 hover:bg-gray-200/60 transition-colors"
                  aria-label="Cerrar menú"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-3 space-y-4">
                <div className="space-y-1">
                  <button
                    onClick={handleReturnToHome}
                    className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-semibold transition-colors ${
                      isPureState
                        ? 'bg-[#18B5A0]/10 text-[#0f766e]'
                        : 'text-gray-700 hover:bg-gray-50'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Home className="h-4 w-4" />
                      Inicio
                    </span>
                    <ChevronRight className="h-4 w-4 opacity-50" />
                  </button>
                </div>

                <div>
                  <p className="px-3 mb-1.5 text-[11px] font-bold uppercase tracking-wider text-gray-400">
                    Categorías
                  </p>
                  <ul className="space-y-0.5">
                    {TABS.map((tab) => {
                      const isSelected = activeTab === tab && (tab !== 'Todos' || isViewingAllCatalog);
                      return (
                        <li key={tab}>
                          <button
                            onClick={() => {
                              if (tab === 'Todos') {
                                setSearchQuery('');
                                setIsSearching(false);
                                setActiveTab('Todos');
                                setIsViewingAllCatalog(true);
                                setIsMenuOpen(false);
                              } else {
                                handleSelectCategory(tab);
                              }
                            }}
                            className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-sm font-medium transition-colors ${
                              isSelected
                                ? 'bg-[#18B5A0] text-white font-bold shadow-sm'
                                : 'text-gray-700 hover:bg-gray-50'
                            }`}
                          >
                            <span>{tab === 'Todos' ? 'Ver todo el catálogo' : tab}</span>
                            <ChevronRight className={`h-4 w-4 ${isSelected ? 'text-white/80' : 'text-gray-300'}`} />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              </div>

              <div className="p-3 border-t border-gray-100 bg-gray-50/70">
                <button
                  onClick={() => {
                    setIsMenuOpen(false);
                    setIsLocationModalOpen(true);
                  }}
                  className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-white border border-gray-200 text-gray-700 hover:border-[#18B5A0] hover:text-[#18B5A0] text-xs font-bold transition-colors shadow-sm"
                >
                  <MapPin className="h-4 w-4" />
                  Ubicación y horarios
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Cart Sidebar */}
      {isCartOpen && (
        <div className="fixed inset-0 z-[60] overflow-hidden">
          <div className="absolute inset-0 bg-black bg-opacity-50 transition-opacity" onClick={() => setIsCartOpen(false)} />
          <div className="fixed inset-y-0 right-0 max-w-sm w-full flex">
            <div className="w-full h-full bg-white shadow-xl flex flex-col">
              <div className="px-4 py-5 border-b border-gray-200 flex items-center justify-between bg-gray-50">
                <h2 className="text-lg font-bold text-gray-900 flex items-center gap-2">
                  <ShoppingBag className="h-5 w-5" />
                  Tu Carrito
                </h2>
                <button onClick={() => setIsCartOpen(false)} className="text-gray-400 hover:text-gray-500">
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
                    {cart.map(item => {
                      const displayImage = item.product.image;
                      const displayPrice = item.product.sellingPrice;

                      return (
                        <li key={item.product.id} className="flex gap-4 border-b border-gray-100 pb-4">
                          <div className="h-16 w-16 bg-gray-50 rounded-lg overflow-hidden flex-shrink-0 flex items-center justify-center">
                            {displayImage ? (
                              <img src={displayImage} alt={item.product.name} className="h-full w-full object-contain" />
                            ) : (
                              <Package className="h-8 w-8 text-gray-300" />
                            )}
                          </div>
                          <div className="flex-1 flex flex-col">
                            <h3 className="text-sm font-bold text-gray-900 line-clamp-1">
                              {item.product.name}
                            </h3>
                            <p className="text-xs text-gray-500">{item.product.brand}</p>
                            <div className="flex items-center justify-between mt-auto pt-2">
                              <span className="font-bold text-gray-900">Bs. {(displayPrice || 0).toFixed(2)}</span>
                              <div className="flex items-center gap-2 bg-gray-50 rounded-lg px-2 py-1">
                                <button onClick={() => updateQuantity(item.product.id, -1)} className="text-gray-500 hover:text-gray-700"><Minus className="h-3 w-3" /></button>
                                <span className="text-xs font-bold w-4 text-center">{item.quantity}</span>
                                <button onClick={() => updateQuantity(item.product.id, 1)} className="text-gray-500 hover:text-gray-700"><Plus className="h-3 w-3" /></button>
                              </div>
                            </div>
                          </div>
                          <button onClick={() => removeFromCart(item.product.id)} className="text-gray-400 hover:text-red-500 flex-shrink-0">
                            <X className="h-4 w-4" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              <div className="border-t border-gray-200 p-4 bg-gray-50">
                <div className="flex justify-between text-base font-bold text-gray-900 mb-4">
                  <p>Total</p>
                  <p>Bs. {cartTotal.toFixed(2)}</p>
                </div>
                <button
                  onClick={handleCheckout}
                  disabled={cart.length === 0}
                  className="w-full bg-[#25D366] hover:bg-[#1DA851] text-white flex items-center justify-center gap-2 py-3 px-4 rounded-xl font-bold transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" fill="currentColor" viewBox="0 0 16 16">
                    <path d="M13.601 2.326A7.854 7.854 0 0 0 7.994 0C3.627 0 .068 3.558.064 7.926c0 1.399.366 2.76 1.057 3.965L0 16l4.204-1.102a7.933 7.933 0 0 0 3.79.965h.004c4.368 0 7.926-3.558 7.93-7.93A7.898 7.898 0 0 0 13.6 2.326zM7.994 14.521a6.573 6.573 0 0 1-3.356-.92l-.24-.144-2.494.654.666-2.433-.156-.251a6.56 6.56 0 0 1-1.007-3.505c0-3.626 2.957-6.584 6.591-6.584a6.56 6.56 0 0 1 4.66 1.931 6.557 6.557 0 0 1 1.928 4.66c-.004 3.639-2.961 6.592-6.592 6.592zm3.615-4.934c-.197-.099-1.17-.578-1.353-.646-.182-.065-.315-.099-.445.099-.133.197-.513.646-.627.775-.114.133-.232.148-.43.05-.197-.1-.836-.308-1.592-.985-.59-.525-.985-1.175-1.103-1.372-.114-.198-.011-.304.088-.403.087-.088.197-.232.296-.346.1-.114.133-.198.198-.33.065-.134.034-.248-.015-.347-.05-.099-.445-1.076-.612-1.47-.16-.389-.323-.335-.445-.34-.114-.007-.247-.007-.38-.007a.729.729 0 0 0-.529.247c-.182.198-.691.677-.691 1.654 0 .977.71 1.916.81 2.049.098.133 1.394 2.132 3.383 2.992.47.205.84.326 1.129.418.475.152.904.129 1.246.08.38-.058 1.171-.48 1.338-.943.164-.464.164-.86.114-.943-.049-.084-.182-.133-.38-.232z"/>
                  </svg>
                  Pedir por WhatsApp
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Location Modal */}
      {isLocationModalOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black bg-opacity-60 backdrop-blur-sm transition-opacity" onClick={() => setIsLocationModalOpen(false)} />
          <div className="bg-white rounded-3xl shadow-2xl overflow-hidden w-full max-w-md relative z-10 animate-in fade-in zoom-in duration-300">
            <button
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
                onError={(e) => { e.currentTarget.style.display = 'none'; }}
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
                  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
                </div>
                <div>
                  <h4 className="font-bold text-gray-900 text-sm uppercase tracking-wider mb-1">Horarios de Atención</h4>
                  <p className="text-gray-600 font-medium text-base">Lunes a sábado<br/>9:30 a 19:30</p>
                </div>
              </div>

              <div className="flex items-start gap-4 p-4 bg-gray-50 rounded-2xl border border-gray-100">
                <div className="bg-blue-100 text-blue-600 p-2.5 rounded-xl flex-shrink-0">
                  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>
                </div>
                <div>
                  <h4 className="font-bold text-gray-900 text-sm uppercase tracking-wider mb-1">Contacto</h4>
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
