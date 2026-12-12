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

export type SpecConfidence = "verified" | "inferred" | "unknown";

export interface UnitPrice {
  amount: number;
  unit: BaseUnit;
  pricePerUnit: number;
  label: string;
  /** Rollos del paquete, cuando el nombre o la ficha los dicen. */
  rolls?: number;
  /** Metros de cada rollo, antes de multiplicar por la cantidad. */
  metersPerRoll?: number;
  /** Precio del paquete dividido por la cantidad de rollos. */
  pricePerRoll?: number;
  confidence?: SpecConfidence;
  /** De dónde salió el contenido: ficha de la cadena, nombre o el mismo EAN en otra cadena. */
  specSource?: string;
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
  /** commertialOffer.ListPrice, en pesos. Si vino en centavos, ya está dividido. */
  offerListPrice?: number;
}

export interface PriceBand {
  lowPrice: number;
  highPrice: number;
}

export interface PriceRange {
  sellingPrice: PriceBand;
  listPrice: PriceBand;
}

/** Mínimo y máximo de un conjunto de precios de góndola. */
export interface SetPriceRange {
  minPrice: number;
  maxPrice: number;
}

export interface SpecFact {
  value: number;
  confidence: SpecConfidence;
  specSource: string;
}

export interface ProductSpecs {
  meters?: SpecFact;
  rolls?: SpecFact;
  metersPerRoll?: SpecFact;
  kilograms?: SpecFact;
  liters?: SpecFact;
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
  /** null cuando no hay precio de góndola (sin stock y el catálogo manda 0). */
  price: number | null;
  listPrice: number | null;
  currency: "ARS";
  /** priceRange de VTEX o el precio crudo de la fuente, en pesos. */
  priceSource?: PriceSource;
  /** Rango de precio de góndola. Si la tienda manda null, se arma con el precio del seller ya normalizado. */
  priceRange?: PriceRange;
  /** Atributos de contenido con fuente y confianza. No incluye metros inventados. */
  specs?: ProductSpecs;
  /** Ficha plana de la cadena (properties, specificationGroups o campos de Constructor). */
  specSheet?: Record<string, string>;
  /** Categorías de la tienda, cuando las publica. */
  categories?: string[];
  /** true cuando el producto no es de la categoría que se buscó. */
  unrelated?: boolean;
  /** El precio por unidad comparable se aleja de la mediana. No cambia el precio publicado. */
  outlier?: boolean;
  /** Cómo se encontró este producto cuando la búsqueda original no alcanzó. */
  matchedVia?: "original" | "variant" | "brand";
  fallbackQuery?: string;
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
  /** Mínimo y máximo de los precios con stock. null si no hay ninguno. */
  priceRange?: SetPriceRange | null;
  /** original, una variante de acentos o plural, o una marca de la categoría. */
  matchedVia?: "original" | "variant" | "brand";
  /** Texto que sí devolvió resultados, cuando no fue la búsqueda original. */
  fallbackQuery?: string;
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
