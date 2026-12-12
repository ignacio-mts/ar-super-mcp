import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { queryVariants, relevantToQuery, searchWithFallback } from "../core/fallback.js";
import { parsePackSize, sanePackUnit } from "../core/money.js";
import { resolveProductWithPeers, resolveSpecs } from "../core/specs.js";
import { groupOffers, sameProductIdentity } from "../stores/compare.js";
import { mapCotoHit } from "../stores/coto.js";
import { mapVtexProduct } from "../stores/vtex.js";
import type { Product, SearchResult } from "../core/types.js";

function offer(partial: Partial<Product> & Pick<Product, "store" | "name" | "price">): SearchResult {
  const product: Product = {
    id: partial.ean || partial.name,
    skuId: "1",
    url: "https://example.test/p",
    listPrice: partial.price,
    currency: "ARS",
    available: true,
    stockReliable: true,
    priceReliable: true,
    promos: [],
    ...partial,
  };
  return { store: product.store, storeName: product.store, query: "q", products: [product] };
}

describe("ronda 5", () => {
  it("Coto lee 2.25cc como 2,25 l cuando la ficha dice litros", () => {
    const product = mapCotoHit(
      {
        value: "Gaseosa Sabor Cola CUNNINGTON Suave 2.25cc",
        data: {
          id: "prod1",
          sku_id: "sku1",
          product_brand: "CUNNINGTON",
          product_format: "Litro",
          product_format_quantity: 1,
          product_list_price: 2890,
          product_main_ean: "7790639003819",
          price: [{ store: "200", listPrice: 2890 }],
          store_availability: ["200"],
        },
      },
      "200",
    );
    assert.equal(product?.unit?.unit, "l");
    assert.equal(product?.unit?.amount, 2.25);
    assert.equal(product?.unit?.pricePerUnit, 1284.44);
    assert.equal(product?.specs?.liters?.confidence, "verified");
    assert.equal(product?.specs?.liters?.specSource, "coto:product_format");
    assert.ok((product?.unit?.pricePerUnit ?? 0) < 5000);
  });

  it("si el volumen sigue sin cerrar, no publica la unidad", () => {
    const sane = sanePackUnit({
      name: "Gaseosa rara 0.01cc",
      price: 2890,
      format: "Litro",
      unit: { amount: 0.00225, unit: "l", pricePerUnit: 1_284_444, label: "" },
    });
    assert.equal(sane.unit, undefined);
    assert.match(sane.alert || "", /no cierra/);
  });

  it("no pluraliza cocina y descarta servilletas como rollos", async () => {
    assert.deepEqual(queryVariants("rollo de cocina"), []);
    const napkin: Product = {
      store: "carrefour",
      id: "1",
      skuId: "1",
      name: "Servilletas de papel Elegante 33 cm. x 32 cm. 80 u.",
      brand: "Elegante",
      url: "https://example.test/p",
      price: 2000,
      listPrice: 2000,
      currency: "ARS",
      available: true,
      stockReliable: true,
      promos: [],
    };
    assert.equal(relevantToQuery(napkin, "rollo de cocina"), false);
    const found = await searchWithFallback("rollo de cocina", 4, async (text) => {
      if (text === "rollo de cocinas") return [napkin];
      return [];
    });
    assert.equal(found.products.length, 0);
    assert.notEqual(found.fallbackQuery, "rollo de cocinas");
    const parsed = parsePackSize("Servilletas de papel Elegante 80 u");
    assert.equal(parsed?.amount, 80);
    assert.equal(parsed?.unit, "un");
    assert.equal(parsed?.rolls, undefined);
  });

  it("el listPrice de Jumbo sale con IVA y no queda debajo de la venta", () => {
    const product = mapVtexProduct(
      {
        productId: "c",
        productName: "Gaseosa Coca-cola Sabor Original 2.25 L",
        priceRange: {
          sellingPrice: { highPrice: 6350, lowPrice: 6350 },
          listPrice: { highPrice: 524793, lowPrice: 524793 },
        },
        items: [
          {
            itemId: "c",
            sellers: [{ sellerId: "1", commertialOffer: { Price: 5200, ListPrice: 429752, AvailableQuantity: 4, IsAvailable: true } }],
          },
        ],
      },
      "jumbo",
    );
    assert.equal(product?.price, 6350);
    assert.equal(product?.listPrice, 6350);
    assert.equal(product?.priceSource?.listPrice, 6350);
    assert.ok((product?.priceSource?.listPrice ?? 0) >= (product?.price ?? 0));
    assert.equal(product?.priceRange?.listPrice.lowPrice, 6350);
    assert.equal(product?.unit?.amount, 2.25);
  });

  it("no agrupa Rendipel con Aliada y no publica un precio de catálogo sin stock imposible", () => {
    const rendipel = mapVtexProduct(
      {
        productId: "r",
        productName: "Rollo De Cocina Rendipel Con Precorte",
        brand: "RENDIPEL",
        items: [
          {
            itemId: "r",
            ean: "7790250092285",
            sellers: [{ sellerId: "1", commertialOffer: { Price: 64.99, ListPrice: 64.99, AvailableQuantity: 0, IsAvailable: false } }],
          },
        ],
      },
      "jumbo",
    );
    assert.equal(rendipel?.available, false);
    assert.equal(rendipel?.price, null);
    assert.match(rendipel?.alerts?.join(" ") || "", /no se publica/i);
    const aliada: Product = {
      store: "changomas",
      id: "a",
      skuId: "a",
      name: "Rollo De Cocina Aliada Hoja Doble 40 Paños 3 U",
      brand: "Aliada",
      ean: "7790250092285",
      url: "https://example.test/a",
      price: 1999,
      listPrice: 1999,
      currency: "ARS",
      available: true,
      stockReliable: true,
      promos: [],
    };
    assert.equal(sameProductIdentity(rendipel as Product, aliada), false);
    const groups = groupOffers([
      { store: "jumbo", storeName: "Jumbo", query: "rollo", products: [rendipel as Product] },
      { store: "changomas", storeName: "ChangoMás", query: "rollo", products: [aliada] },
    ]);
    assert.equal(groups.length, 2);
    assert.ok(groups.every((group) => group.offers.length === 1));
    assert.match(groups.map((group) => group.alerts.join(" ")).join(" "), /otra marca/);
  });

  it("un producto sin stock y precio 0 publica price null", () => {
    const product = mapVtexProduct(
      {
        productId: "z",
        productName: "Yerba sin stock",
        items: [
          {
            itemId: "z",
            sellers: [{ sellerId: "1", commertialOffer: { Price: 0, ListPrice: 0, AvailableQuantity: 0, IsAvailable: false } }],
          },
        ],
      },
      "carrefour",
    );
    assert.equal(product?.available, false);
    assert.equal(product?.price, null);
    assert.equal(product?.listPrice, null);
  });

  it("la búsqueda y el grupo traen priceRange con min y max", () => {
    const groups = groupOffers([
      offer({ store: "jumbo", name: "Leche 1 l", ean: "7790000000001", price: 3000, unit: { amount: 1, unit: "l", pricePerUnit: 3000, label: "" } }),
      offer({ store: "vea", name: "Leche 1 l", ean: "7790000000001", price: 2500, unit: { amount: 1, unit: "l", pricePerUnit: 2500, label: "" } }),
    ]);
    assert.deepEqual(groups[0]?.priceRange, { minPrice: 2500, maxPrice: 3000 });
  });

  it("Carrefour marca rollos y metros de la ficha como verified", () => {
    const specs = resolveSpecs({
      store: "carrefour",
      name: "Papel higiénico doble hoja Higienol plus x4 30 mts",
      brand: "Higienol",
      sheet: {
        "Cantidad de rollos por pack": "4 unidades",
        "Cantidad de metros por rollo": "30 mts",
      },
    });
    assert.equal(specs.rolls?.value, 4);
    assert.equal(specs.rolls?.confidence, "verified");
    assert.equal(specs.metersPerRoll?.value, 30);
    assert.equal(specs.metersPerRoll?.confidence, "verified");
    assert.equal(specs.meters?.value, 120);
    assert.equal(specs.meters?.confidence, "verified");
    assert.equal(specs.metersPerRoll?.specSource, "carrefour:Cantidad de metros por rollo");
  });

  it("Día confirma 1 kg de la ficha y no pisa un paquete de 500 g", () => {
    const kilo = resolveSpecs({
      store: "dia",
      name: "Yerba Mate Mañanita 4 Flex 1 Kg",
      sheet: { UnidaddeMedida: "1 Kg", PrecioPorUnd: "6140.00" },
    });
    assert.equal(kilo.kilograms?.value, 1);
    assert.equal(kilo.kilograms?.confidence, "verified");
    assert.equal(kilo.kilograms?.specSource, "dia:UnidaddeMedida");
    const half = resolveSpecs({
      store: "dia",
      name: "Yerba Mate Mañanita 4 Flex 500 Gr.",
      sheet: { UnidaddeMedida: "1 Kg", PrecioPorUnd: "6560.00" },
    });
    assert.equal(half.kilograms?.value, 0.5);
    assert.equal(half.kilograms?.confidence, "inferred");
  });

  it("Elegante usa la misma fuente de metros por rollo con o sin otras cadenas", () => {
    const subject: Product = {
      store: "changomas",
      id: "1",
      skuId: "1",
      name: "Papel Higienico Elegante Blanco Hoja Simple 4u",
      brand: "Elegante",
      ean: "7793344904143",
      url: "https://example.test/e",
      price: 2669,
      listPrice: 2669,
      currency: "ARS",
      available: true,
      stockReliable: true,
      promos: [],
      specSheet: {
        "Gramaje factor de conversión": "120",
        "Gramaje de unidad de medida": "M",
      },
    };
    const peer: Product = {
      ...subject,
      store: "jumbo",
      id: "2",
      name: "Papel Higienico Elegante 30 m 4 un",
      specSheet: {},
    };
    const alone = resolveSpecs({
      store: subject.store,
      name: subject.name,
      brand: subject.brand,
      sheet: subject.specSheet || {},
    });
    const withPeer = resolveProductWithPeers(subject, [peer], []);
    assert.equal(withPeer.specs?.metersPerRoll?.specSource, alone.metersPerRoll?.specSource);
    assert.equal(withPeer.specs?.metersPerRoll?.value, 30);
  });

  it("unidades mezcladas dejan comparableUnit null y una alerta", () => {
    const groups = groupOffers([
      offer({
        store: "dia",
        name: "Papel Higienico Felpita 4 u",
        brand: "Felpita",
        ean: "7791828900377",
        price: 2200,
        unit: { amount: 4, unit: "un", pricePerUnit: 550, label: "", rolls: 4, pricePerRoll: 550 },
      }),
      offer({
        store: "jumbo",
        name: "Papel Higienico Felpita 30 m",
        brand: "Felpita",
        ean: "7791828900377",
        price: 2400,
        unit: { amount: 30, unit: "m", pricePerUnit: 80, label: "" },
      }),
    ]);
    assert.equal(groups.length, 1);
    assert.equal(groups[0]?.comparableUnit, null);
    assert.match(groups[0]?.alerts.join(" ") || "", /unidades distintas/);
  });
});
