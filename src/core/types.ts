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

export interface UnitPrice {
  amount: number;
  unit: BaseUnit;
  pricePerUnit: number;
  label: string;
  /** Rollos del paquete, cuando el nombre los dice. */
  rolls?: number;
  /** Metros de cada rollo, antes de multiplicar por la cantidad. */
  metersPerRoll?: number;
  /** Precio del paquete dividido por la cantidad de rollos. */
  pricePerRoll?: number;
}

export interface PriceSource {
  /** De dónde salió el precio de góndola que se publica en `price`. */
  source: "priceRange" | "commercialOffer" | "constructor";
  /** Mínimo de priceRange.sellingPrice, cuando la tienda lo manda. */
  sellingPrice?: number;
  /** Mínimo de priceRange.listPrice, sin normalizar. */
  listPrice?: number;
  /** commertialOffer.Price o el precio de sucursal de Coto. */
  offerPrice?: number;
  /** commertialOffer.ListPrice, sin normalizar. */
  offerListPrice?: number;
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
  price: number;
  listPrice: number;
  currency: "ARS";
  /** priceRange de VTEX o el precio crudo de la fuente, además del precio ya normalizado. */
  priceSource?: PriceSource;
  available: boolean;
  stock?: number;
  stockReliable: boolean;
  /** false cuando el precio indexado no es un precio de góndola vigente. */
  priceReliable?: boolean;
  /** Mejor precio unitario aplicando como mucho una promo que afecta el precio. */
  bestEffectivePrice?: number;
  alerts?: string[];
  sellerId?: string;
  sellerName?: string;
  unit?: UnitPrice;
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
  pricingStoreId?: string;
  note?: string;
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
  unit?: UnitPrice;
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
