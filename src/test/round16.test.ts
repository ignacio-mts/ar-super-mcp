import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkSearch } from "../invariants/check.js";
import { round2 } from "../core/money.js";
import { enrichComparedProducts } from "../core/specs.js";
import type { Product, SearchResult } from "../core/types.js";
import { groupOffers } from "../stores/compare.js";
import { mapCotoHit } from "../stores/coto.js";
import { mapVtexProduct } from "../stores/vtex.js";

function vtex(name: string, price: number, extra: Record<string, unknown> = {}, store = "carrefour", ean = "7798152222151") {
  return mapVtexProduct(
    {
      productId: name,
      productName: name,
      link: "https://example.test/p",
      categories: ["/Almacén/Conservas/Atún/"],
      ...extra,
      items: [
        {
          itemId: "1",
          ean,
          measurementUnit: "un",
          unitMultiplier: 1,
          sellers: [
            {
              sellerId: "1",
              commertialOffer: { Price: price, ListPrice: price, AvailableQuantity: 8, IsAvailable: true },
            },
          ],
        },
      ],
    },
    store,
  );
}

function coto(name: string, price: number, data: Record<string, unknown> = {}) {
  return mapCotoHit(
    {
      value: name,
      data: {
        id: "prod16",
        sku_id: "sku16",
        product_list_price: price,
        price: [{ store: "200", listPrice: price, priceWithoutTax: price * 0.8 }],
        store_availability: ["200"],
        ...data,
      },
    },
    "200",
  );
}

function priced(partial: Partial<Product> & Pick<Product, "name" | "price">): Product {
  return {
    store: partial.store || "dia",
    id: partial.id || partial.name,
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
}

function result(store: string, query: string, products: Product[]): SearchResult {
  return { store, storeName: store, query, products };
}

describe("ronda 16", () => {
  it("un kilo de ficha no pisa el peso explícito si no es N veces ese peso", () => {
    const name = "Traviata Crackers X3 324g";
    const separated = "Galletitas Crackers Pack Familiar X3 Traviata 324g";
    for (const label of [name, separated]) {
      const product = coto(label, 2664, { product_format: "Kilogramo", product_format_quantity: 1 });
      assert.equal(product?.unit?.amount, 0.324, label);
      assert.equal(product?.unit?.unit, "kg");
      assert.equal(product?.unit?.pricePerUnit, round2(2664 / 0.324));
      assert.notEqual(product?.unit?.confidence, "verified", label);
      assert.equal(product?.specs?.kilograms?.value, 0.324);
      assert.notEqual(product?.unit?.specSource, "coto:product_format", label);
      const codes = checkSearch({ store: "coto", storeName: "Coto", query: "galletitas", products: [product!] }).map(
        (item) => item.code,
      );
      assert.equal(codes.includes("sheet-overrode-name"), false, label);
    }

    const backed = coto(separated, 2664, { product_format: "Gramos", product_format_quantity: 972 });
    assert.equal(backed?.unit?.amount, 0.972);
    assert.equal(backed?.unit?.confidence, "verified");
    assert.match(backed?.unit?.specSource || "", /product_format/);

    const sheetWon = priced({
      store: "coto",
      name: separated,
      price: 2664,
      categories: ["/Almacén/Galletitas/"],
      unit: {
        amount: 1,
        unit: "kg",
        pricePerUnit: 2664,
        label: "",
        confidence: "verified",
        specSource: "coto:product_format",
      },
    });
    const overridden = checkSearch({ store: "coto", storeName: "Coto", query: "galletitas", products: [sheetWon] }).map(
      (item) => item.code,
    );
    assert.ok(overridden.includes("sheet-overrode-name"));
  });

  it("la búsqueda y el compare usan el mismo tamaño para el atún x3 80 g", () => {
    const gramaje = {
      "Gramaje factor de conversión": ["0.00100000"],
      "Gramaje de unidad de consumo": ["240.00"],
      "Gramaje de unidad de medida": ["GRM"],
    };
    for (const label of [
      "Lomito de atún al natural Carrefour Classic x3 80 grs",
      "Lomito de atún en aceite Carrefour Classic x3 80 grs",
    ]) {
      const searched = vtex(label, 5990, gramaje);
      assert.equal(searched?.unit?.amount, 0.24, label);
      assert.equal(searched?.unit?.unit, "kg");
      assert.match(searched?.unit?.specSource || "", /gramaje/i);
      const results = [result("carrefour", "atun", [searched!])];
      enrichComparedProducts(results);
      const compared = results[0]?.products[0];
      assert.equal(compared?.unit?.amount, searched?.unit?.amount, label);
      assert.equal(compared?.unit?.unit, searched?.unit?.unit);
      assert.equal(compared?.unit?.pricePerUnit, round2(5990 / 0.24));
      const groups = groupOffers(results);
      const offer = groups[0]?.offers[0];
      assert.equal(offer?.product.unit?.amount, 0.24, label);
      assert.notEqual(offer?.outlier, true, label);
      assert.ok(groups[0]?.priceRange, label);
    }
  });

  it("el consenso de EAN no pisa un 473 ml que el nombre dice explícito", () => {
    const ean = "7790000000473";
    // El 2,838 l de la mayoría no siempre trae el conteo en el nombre: a veces es la ficha.
    const six = (store: string, name = "Cerveza Stella Artois Pack Latas 473 CC"): SearchResult =>
      result(store, "cerveza", [
        priced({
          store,
          name,
          ean,
          price: 25728,
          unit: {
            amount: 2.838,
            unit: "l",
            pricePerUnit: round2(25728 / 2.838),
            label: "",
            specSource: `${store}:nombre`,
          },
        }),
      ]);
    const dia = result("dia", "cerveza", [
      priced({
        store: "dia",
        name: "Cerveza Vintage Stella Artois 473 Ml.",
        ean,
        price: 2705,
        unit: { amount: 0.473, unit: "l", pricePerUnit: round2(2705 / 0.473), label: "", specSource: "dia:nombre" },
      }),
    ]);
    const groups = groupOffers([
      six("coto", "Cerveza Stella Artois Pack Latas 473 CC 6 Unidades"),
      six("jumbo"),
      six("vea"),
      dia,
    ]);
    const offer = groups.find((group) => group.ean === ean)?.offers.find((item) => item.store === "dia");
    assert.equal(offer?.product.unit?.amount, 0.473);
    assert.equal(offer?.product.unit?.unit, "l");
    assert.equal(offer?.product.unit?.pricePerUnit, round2(2705 / 0.473));
    assert.notEqual(offer?.product.unit?.specSource, "ean:consenso");
    const pack = groups.find((group) => group.ean === ean)?.offers.find((item) => item.store === "coto");
    assert.ok(Math.abs((pack?.product.unit?.amount || 0) - 2.838) < 1e-6);
  });
});
