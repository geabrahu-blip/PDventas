import { useRef, useEffect, useState } from 'react';
import { Package } from 'lucide-react';
import { getEffectiveOriginalPrice } from '../utils/pricing';
import { getAvailableDecants, isSealedAvailable } from '../utils/decants';

interface ProductCarouselProps {
  title: string;
  products: any[];
  onViewAll?: () => void;
  onAddToCart: (product: any) => void;
  onSelectProduct: (product: any) => void;
}

export default function ProductCarousel({
  title,
  products,
  onViewAll,
  onAddToCart,
  onSelectProduct,
}: ProductCarouselProps) {
  const carouselRef = useRef<HTMLDivElement>(null);
  const [isAutoScrolling, setIsAutoScrolling] = useState(true);

  useEffect(() => {
    if (!isAutoScrolling || !carouselRef.current || !products || products.length === 0) return;

    const intervalId = setInterval(() => {
      const carousel = carouselRef.current;
      if (!carousel) return;
      const firstChild = carousel.children[0] as HTMLElement;
      if (!firstChild) return;

      const itemWidth = firstChild.offsetWidth + 12;

      if (carousel.scrollLeft + carousel.clientWidth >= carousel.scrollWidth - 10) {
        carousel.scrollTo({ left: 0, behavior: 'smooth' });
      } else {
        carousel.scrollBy({ left: itemWidth, behavior: 'smooth' });
      }
    }, 5000);

    return () => clearInterval(intervalId);
  }, [isAutoScrolling, products]);

  const handleInteraction = () => {
    setIsAutoScrolling(false);
  };

  if (!products || products.length === 0) return null;

  return (
    <div className="mb-6 sm:mb-8">
      <div className="flex items-center justify-between mb-2.5 px-1">
        <h2 className="text-lg sm:text-xl font-bold text-gray-900 tracking-tight">{title}</h2>
        {onViewAll && (
          <button
            type="button"
            onClick={onViewAll}
            className="text-xs sm:text-sm font-semibold text-primary-600 hover:text-primary-700 transition-colors"
          >
            Ver todos
          </button>
        )}
      </div>

      <div
        ref={carouselRef}
        className="flex overflow-x-auto gap-2.5 sm:gap-3.5 snap-x pb-2.5 scrollbar-hide hide-scrollbar px-1"
        style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
        onTouchStart={handleInteraction}
        onMouseDown={handleInteraction}
      >
        {products.map(product => {
          const displayImage = product.image;
          const displayPrice = product.sellingPrice;
          const originalPrice = getEffectiveOriginalPrice(displayPrice, product.originalPrice);
          const displayCapacity = product.capacity;
          const hasDiscount = Boolean(originalPrice && originalPrice > displayPrice);
          const discountPercent =
            hasDiscount && originalPrice
              ? Math.round(((originalPrice - displayPrice) / originalPrice) * 100)
              : 0;
          const enabledDecants = getAvailableDecants(product).filter((d) => d.price > 0);
          const sealedInStock = isSealedAvailable(product);

          return (
            <div
              key={product.id}
              onClick={() => onSelectProduct(product)}
              className="w-[44vw] sm:w-[215px] md:w-[235px] flex-shrink-0 snap-start bg-white rounded-2xl shadow-[0_3px_16px_rgb(0,0,0,0.05)] border border-gray-100 overflow-hidden hover:shadow-[0_10px_28px_rgba(24,181,160,0.14)] transition-all duration-300 group flex flex-col cursor-pointer"
            >
              {/* Image Container (Option 1A: bigger photo proportion, minimal padding) */}
              <div className="h-40 sm:h-52 bg-gradient-to-br from-white via-gray-50 to-gray-100/80 relative overflow-hidden flex items-center justify-center p-1.5 sm:p-2">
                {displayImage ? (
                  <img
                    src={displayImage}
                    alt={product.name}
                    loading="lazy"
                    className="w-full h-full object-contain group-hover:scale-105 transition-transform duration-500 drop-shadow-md"
                  />
                ) : (
                  <Package className="w-14 h-14 sm:w-18 sm:h-18 text-gray-200" />
                )}
                {product.gender && (
                  <span className="absolute top-1.5 left-1.5 bg-white/90 backdrop-blur-md text-[8px] sm:text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded-full text-primary-900 shadow-sm border border-gray-100">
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

              {/* Compact Details (Option 1A: no redundant "PRECIO" label) */}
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

                {enabledDecants.length > 0 && (
                  <div className="flex flex-wrap gap-1 mb-1.5">
                    {!sealedInStock && (
                      <span className="bg-amber-50 border border-amber-200 text-amber-800 text-[8px] sm:text-[9px] px-1.5 py-0.5 rounded-full font-semibold">
                        Solo decants
                      </span>
                    )}
                    {enabledDecants.map((decant) => (
                      <span
                        key={decant.size}
                        className="bg-purple-50 border border-purple-100 text-purple-700 text-[8px] sm:text-[9px] px-1.5 py-0.5 rounded-full font-semibold"
                      >
                        {decant.size} · Bs. {decant.price}
                      </span>
                    ))}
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
                      onAddToCart(product);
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
      <style>{`
        .scrollbar-hide::-webkit-scrollbar {
            display: none;
        }
      `}</style>
    </div>
  );
}
