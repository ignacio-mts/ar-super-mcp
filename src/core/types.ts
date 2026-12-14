export type SortOrder = "relevance" | "price_asc" | "price_desc";

export type PromoKind = "price" | "quantity" | "payment" | "other" | "precio_rebajado";

export interface Promo {
  label: string;
  kind: PromoKind;
  description?: string;
  minimumQuantity?: number;
  percentOff?: number;
  promoPrice?: number;
  regularPrice?: number;
  /**
   * false cuando es un banner (Hasta N% off, Cyber Monday) o un medio de pago
   * que no cambia el precio de góndola. Esas promos no entran en el precio efectivo.
   */
  affectsPrice?: boolean;
  /** Precio unitario si se aplica solo esta promo, sin acumular otras. */
  effectiveUnitPrice?: number;
}

export type BaseUnit = "kg" | "l" | "un" | "m";

/**
 * De dónde salió el número que publicamos en `price` y `listPrice`.
 * `price` es el del payload, en pesos. En Jumbo, Disco y Vea `listPrice` es
 * PriceWithoutDiscount (pesos): ListPrice de esas cadenas está en centavos.
 */
export interface PriceSource {
  source: "priceRange" | "commercialOffer" | "constructor";
  /** Número publicado en `price`. En VTEX es priceRange.sellingPrice.lowPrice o commertialOffer.Price. */
  sellingPrice?: number;
  /** Número publicado en `listPrice`, en pesos, en la misma escala que `price`. */
  listPrice?: number;
  /** commertialOffer.Price, tal cual. */
  offerPrice?: number;
  /** commertialOffer.ListPrice, tal cual. En Jumbo, Disco y Vea queda en centavos y no es el listPrice publicado. */
  offerListPrice?: number;
  /** commertialOffer.PriceWithoutDiscount, tal cual. En Jumbo, Disco y Vea es el listPrice de la góndola cuando ya está en pesos. */
  priceWithoutDiscount?: number;
  highSellingPrice?: number;
  highListPrice?: number;
}

/** Mínimo y máximo de precios de góndola ya publicados. No sale de un tamaño inferido. */
export interface SetPriceRange {
  minPrice: number;
  maxPrice: number;
}

/**
 * Tamaño y unidad tal como los manda el sitio.
 * No está normalizado: gramaje, measurementUnit y PrecioPorUnd se copian.
 */
export interface SiteRaw {
  gramaje?: Record<string, string>;
  measurementUnit?: string;
  unitMultiplier?: number;
  precioPorUnd?: string;
  productFormat?: string;
  productFormatQuantity?: number;
  /** Campo formatPrice de Coto, sin interpretarlo como $/kg. */
  formatPrice?: number;
  specs?: Record<string, string>;
}

/** Un tamaño leído del nombre. Nunca está verificado. */
export interface NameSize {
  amount: number;
  unit: BaseUnit;
  /** Unidades del pack, si el nombre las dice aparte del peso o el volumen. */
  count?: number;
  source: "name";
}

/** Precio por unidad que el sitio publica (PrecioPorUnd o un "$/kg" explícito). */
export interface SiteUnitPrice {
  amount: number;
  /** Texto de la unidad, como lo escribió el sitio. */
  unit: string;
  source: "site";
}

/** price / sizeFromName.amount. No es un dato del sitio. */
export interface DerivedUnitPrice {
  pricePerUnit: number;
  unit: BaseUnit;
  source: "derived";
}

export interface Product {
  store: string;
  id: string;
  skuId: string;
  name: string;
  brand?: string;
  ean?: string;
  url: string;
  imageUrl?: string;
  /** null cuando el payload no trae un precio de góndola mayor a cero. */
  price: number | null;
  listPrice: number | null;
  currency: "ARS";
  /** El número crudo del campo que usamos como precio. */
  priceSource?: PriceSource;
  /** Tamaño, unidad y precios por unidad que manda el sitio, sin interpretar. */
  raw?: SiteRaw;
  sizeFromName?: NameSize;
  unitPrice?: SiteUnitPrice;
  derivedUnitPrice?: DerivedUnitPrice;
  available: boolean;
  stock?: number;
  /** false cuando el stock es un tope del seller (99999), no la góndola. */
  stockReliable: boolean;
  sellerId?: string;
  sellerName?: string;
  promos: Promo[];
  pricingStoreId?: string;
  availableStoreIds?: string[];
}

export interface SearchResult {
  store: string;
  storeName: string;
  query: string;
  total?: number;
  products: Product[];
  postalCode?: string;
  /** CP que se pidió, cuando los precios salieron de otro. */
  postalCodeRequested?: string;
  pricingStoreId?: string;
  note?: string;
  /** El sitio respondió, pero esta zona no tiene góndola o el CP de respaldo cambió el origen del precio. */
  locationWarning?: string;
  /** La búsqueda publicada salió de otra palabra (singular, plural o talco/polvo) porque la pedida no trajo ese nombre. */
  searchNote?: string;
  /** De dónde salió el precio cuando no es el CP o la sucursal pedidos. */
  coverage?: CoverageNote;
  /** Mínimo y máximo de los `price` publicados en este resultado. null si no hay ninguno. */
  priceRange?: SetPriceRange | null;
}

export interface CoverageNote {
  requestedPostalCode?: string;
  usedPostalCode?: string;
  requestedStoreId?: string;
  usedStoreId?: string;
  reason: string;
}

export interface LocationOption {
  id: string;
  name: string;
  kind: "postal_code" | "seller" | "branch" | "pricing_store";
  postalCode?: string;
  city?: string;
  address?: string;
  sellerId?: string;
  note?: string;
}

export interface StoreContext {
  postalCode?: string;
  storeId?: string;
  sellerId?: string;
  limit?: number;
  sort?: SortOrder;
  /**
   * undefined: usar la tabla de cobertura. []: no reintentar.
   * Una lista reemplaza la tabla para esta búsqueda.
   */
  fallbackPostalCodes?: string[];
  /** Coto: sucursales a probar si la pedida no tiene fila de precio. */
  fallbackStoreIds?: string[];
}

export interface CartItem {
  productId: string;
  skuId: string;
  sellerId?: string;
  name: string;
  quantity: number;
  price: number;
  listPrice: number;
  ean?: string;
  url: string;
  imageUrl?: string;
  promos: Promo[];
  available: boolean;
}

export interface CartRemote {
  synced: boolean;
  orderFormId?: string;
  total?: number;
  checkoutUrl?: string;
  messages: string[];
}

export interface Cart {
  store: string;
  items: CartItem[];
  postalCode?: string;
  pricingStoreId?: string;
  updatedAt: string;
  remote?: CartRemote;
}

export interface RemoteQuote {
  orderFormId?: string;
  synced: boolean;
  total?: number;
  checkoutUrl?: string;
  messages: string[];
  items: Array<{
    skuId: string;
    quantity: number;
    price: number;
    listPrice: number;
    available: boolean;
  }>;
}

export interface StoreAdapter {
  id: string;
  name: string;
  homepage: string;
  /** El armado del carrito en este servidor no pide usuario. */
  loginRequiredToBuildCart: boolean;
  /** Pagar y cerrar el pedido se hace en el sitio, con la sesión del usuario. */
  loginRequiredToPay: boolean;
  limitations: string;
  search(query: string, ctx: StoreContext): Promise<SearchResult>;
  getProduct(id: string, ctx: StoreContext): Promise<Product | null>;
  listLocations(ctx: StoreContext): Promise<LocationOption[]>;
  quoteCart?(cart: Cart): Promise<RemoteQuote>;
}
