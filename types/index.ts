export type Role = 'admin' | 'user';

export interface User {
  id: string; // Firebase Auth UID
  name: string;
  username?: string;
  email: string; // Used internally for Firebase Auth
  role: Role;
  storeId?: string; // assigned store for standard user
}

export type InventoryCountStatus = 'pending_count' | 'counted';

export interface Product {
  id: string;
  image: string; // base64 or URL
  priceBs: number;
  units: number;
  totalPrice: number; // calculated
  wholesalePrice: number;
  sellingPrice: number;
  originalPrice?: number;
  name: string;

  // New optional fields for compatibility
  brand?: string;
  category?: string;
  gender?: string; // e.g. 'Mujer' | 'Varón' | 'Unisex'
  capacity?: string; // e.g., '100 ml', '50 g'
  categoryType?: string; // e.g., 'Skincare', 'Makeup', 'Perfumes'
  expirationDate?: string;
  barcode?: string;

  // Optional perfume metadata & ZIP import traceability
  perfumeType?: string; // e.g., 'EDP', 'EDT', 'Extrait' (distinct from commercial category)
  duration?: string; // e.g., '8-10 horas'
  inventoryStatus?: InventoryCountStatus;
  sourceSystem?: string; // e.g., 'kaoru-parfums'
  sourceProductId?: string;
  importBatchId?: string;

  // Decants
  hasDecants?: boolean;
  decant5mlEnabled?: boolean;
  decants5ml?: number;
  decant5mlPrice?: number;
  decant10mlEnabled?: boolean;
  decants10ml?: number;
  decant10mlPrice?: number;
  decant30mlEnabled?: boolean;
  decants30ml?: number;
  decant30mlPrice?: number;
  /** @deprecated Legacy field kept only for passive compatibility with old Firestore records */
  openedBottleMl?: number;
}

export interface InventoryItem {
  id: string; // unique ID for this inventory entry
  productId: string; // reference to the original product/purchase
  storeId: string; // 'bodega' or specific store ID
  units: number; // current stock in this store

  // Denormalized fields for easy access without joining
  name: string;
  brand?: string;
  category?: string;
  gender?: string;
  capacity?: string;
  categoryType?: string;
  expirationDate?: string;
  barcode?: string;
  image: string;
  priceBs: number;
  wholesalePrice: number;
  sellingPrice: number;
  originalPrice?: number;

  // Optional perfume metadata & ZIP import traceability
  perfumeType?: string;
  duration?: string;
  inventoryStatus?: InventoryCountStatus;
  sourceSystem?: string;
  sourceProductId?: string;
  importBatchId?: string;

  // Decants
  hasDecants?: boolean;
  decant5mlEnabled?: boolean;
  decants5ml?: number;
  decant5mlPrice?: number;
  decant10mlEnabled?: boolean;
  decants10ml?: number;
  decant10mlPrice?: number;
  decant30mlEnabled?: boolean;
  decants30ml?: number;
  decant30mlPrice?: number;
  /** @deprecated Legacy field kept only for passive compatibility with old Firestore records */
  openedBottleMl?: number;
}

export interface PublicCatalogItem {
  id: string; // matches inventory item id
  productId: string;
  storeId: string;
  units: number;
  name: string;
  brand?: string;
  category?: string;
  gender?: string;
  capacity?: string;
  categoryType?: string;
  expirationDate?: string;
  image: string;
  sellingPrice: number;
  originalPrice?: number;
  // NO priceBs or wholesalePrice

  // Decants (only enabled sizes are synced)
  hasDecants?: boolean;
  decant5mlEnabled?: boolean;
  decants5ml?: number;
  decant5mlPrice?: number;
  decant10mlEnabled?: boolean;
  decants10ml?: number;
  decant10mlPrice?: number;
  decant30mlEnabled?: boolean;
  decants30ml?: number;
  decant30mlPrice?: number;
}

export interface Purchase {
  id: string;
  name: string;
  date: string;
  createdAt: number;
}

export interface Store {
  id: string;
  name: string;
  location?: string;
}

export interface Transfer {
  id: string;
  productId: string;
  fromStoreId: string; // 'bodega' or store.id
  toStoreId: string;
  quantity: number;
  date: string;
}

export interface SaleItem {
  productId: string;
  name: string;
  quantity: number;
  price: number;
  subtotal: number;
  variationType?: 'sealed' | '5ml' | '10ml' | '30ml' | 'opened';
  categoryType?: string;
}

export interface Sale {
  id: string;
  storeId: string;
  userId?: string;
  userName?: string;
  clientName: string;
  items: SaleItem[];
  subtotal: number;
  total: number; // subtotal minus discount
  globalDiscount?: number; // amount of discount applied to the total
  discount?: number; // Alias for globalDiscount used for legacy compat or strict mapping
  discountPercent?: number; // Equivalent percentage (0..100) relative to subtotal
  discountReason?: string;
  paymentMethod: 'Cash' | 'QR' | 'Mixto';
  amountCash?: number;
  amountQR?: number;
  date: string;
  status?: 'PENDING_QR' | 'PAID';
}

export interface KardexLog {
  id: string;
  productId: string;
  quantity: number;
  date: string;
  reason: string;
  timestamp: number;
  type: 'ENTRADA' | 'SALIDA' | 'AJUSTE';
  deliveryId?: string;
  source?: 'ADMIN_ADJUST' | 'DELIVERY' | string;
  variationType?: DeliveryVariationType | 'opened';
  userId?: string;
  userName?: string;
  productName?: string;
  previousValue?: number;
  newValue?: number;
}

export type DeliveryVariationType = 'sealed' | '5ml' | '10ml' | '30ml';
export type DeliveryStatus = 'ACTIVE' | 'VOIDED';

export interface DeliveryItem {
  productId: string;
  name: string;
  categoryType: string;
  variationType: DeliveryVariationType;
  quantity: number;
}

export interface Delivery {
  id: string;
  date: string; // ISO string
  timestamp: number;
  userId: string;
  userName: string;
  note?: string;
  status: DeliveryStatus;
  voidReason?: string;
  voidedAt?: string;
  voidedBy?: string;
  items: DeliveryItem[];
}

export type RestockStatus = 'PENDIENTE' | 'COMPRADO' | 'COMPRADO_PARCIAL' | 'AGOTADO_PROVEEDOR';

export interface RestockItem {
  id: string;
  productId?: string; // Optional because they can add a free-text item
  productName: string;
  requestedQuantity: number;
  status: RestockStatus;
  adminNotes?: string;
  createdAt: number;
  createdBy: string; // User name or ID who requested it
}
export interface CatalogConfig {
  featuredBrands: string[];
}
