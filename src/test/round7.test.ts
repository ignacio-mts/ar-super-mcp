import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { applyQueryRelevance } from "../core/fallback.js";
import { priceSpan } from "../core/money.js";
import { mapCotoHit } from "../stores/coto.js";
import { mapVtexProduct } from "../stores/vtex.js";
import type { Product } from "../core/types.js";

function vtexCheese(name: string, price: number, measurement: { measurementUnit: string; unitMultiplier: number }, extra?: Record<string, unknown>) {
  return mapVtexProduct(
    {
      productId: "q",
      productName: name,
      brand: "Barraza",
      ...extra,
      items: [
        {
          itemId: "q",
          ean: "7790000000101",
          ...measurement,
          sellers: [
            {
              sellerId: "1",
              commertialOffer: { Price: price, ListPrice: price, AvailableQuantity: 8, IsAvailable: true },
            },
          ],
        },
      ],
    },
    "disco",
  );
}

describe("ronda 7", () => {
  it("un pesable no se toma como 0,1 kg", () => {
    const barraza = vtexCheese("Queso Cremoso Barraza", 12490, { measurementUnit: "kg", unitMultiplier: 0.1 });
    assert.equal(barraza?.unit?.unit, "kg");
    assert.equal(barraza?.unit?.amount, 1);
    assert.equal(barraza?.unit?.pricePerUnit, 12490);
    assert.equal(barraza?.unit?.specSource, "vtex:measurementUnit");
    assert.equal(barraza?.price, 12490);

    const cremon = vtexCheese(
      "Queso Doble Crema Sin Lactosa Cremón Paquete X Kg La Serenisima",
      21590,
      { measurementUnit: "kg", unitMultiplier: 0.1 },
      { properties: [{ name: "Contenido", values: ["1 Kg"] }] },
    );
    assert.equal(cremon?.unit?.amount, 1);
    assert.equal(cremon?.unit?.unit, "kg");
    assert.equal(cremon?.unit?.pricePerUnit, 21590);

    const invented = vtexCheese(
      "Queso en hebras",
      3000,
      { measurementUnit: "un", unitMultiplier: 1 },
      {
        properties: [
          { name: "Gramaje factor de conversión", values: ["0.1"] },
          { name: "Gramaje de unidad de medida", values: ["kg"] },
        ],
      },
    );
    assert.equal(invented?.unit, undefined);
    assert.match(invented?.alerts?.join(" ") || "", /0,1 kg/);
  });

  it("Coto lee x kg, Xkg y X Kg como precio por kilo", () => {
    const names = [
      "Queso Cremoso Fraccionado LA PAULINA Xkg",
      "Cremoso PRIMERA MARCA Xkg",
      "Queso Cremoso PUNTA DEL AGUA X Kg",
      "Queso Cremoso Horma Puyehue X Kg",
    ];
    for (const name of names) {
      const product = mapCotoHit(
        {
          value: name,
          data: {
            id: "prod1",
            sku_id: "sku1",
            product_brand: "LA PAULINA",
            product_list_price: 8499,
            store_availability: ["200"],
            price: [{ store: "200", listPrice: 8499, priceWithoutTax: 7000 }],
            ...(name.includes("Puyehue") ? { product_format: "Kilogramo", product_format_quantity: 1 } : {}),
          },
        },
        "200",
      );
      assert.equal(product?.unit?.unit, "kg", name);
      assert.equal(product?.unit?.amount, 1, name);
      assert.equal(product?.unit?.pricePerUnit, 8499, name);
    }
  });

  it("un electro en una búsqueda de alimentos queda al final y fuera del priceRange", () => {
    const rice = (name: string, price: number): Product => ({
      store: "carrefour",
      id: name,
      skuId: "1",
      name,
      url: "https://example.test/p",
      price,
      listPrice: price,
      currency: "ARS",
      available: true,
      stockReliable: true,
      promos: [],
      categories: ["/Almacén/Arroz y legumbres/Arroz/"],
    });
    const cooker: Product = {
      store: "carrefour",
      id: "olla",
      skuId: "olla",
      name: "Arrocera Eléctrica Riceron Gadnic Olla Eléctrica Vaporera Multi Función 1.5L",
      brand: "Gadnic",
      url: "https://example.test/olla",
      price: 86599,
      listPrice: 86599,
      currency: "ARS",
      available: true,
      stockReliable: true,
      promos: [],
      categories: ["/Electro y tecnología/Pequeños electrodomésticos/Cocción/"],
      unit: { amount: 1.5, unit: "l", pricePerUnit: 57732.67, label: "" },
    };
    const onlyCategory: Product = {
      ...cooker,
      id: "otro",
      name: "Riceron Gadnic multiuso",
      unit: undefined,
      price: 50000,
      listPrice: 50000,
    };
    const ranked = applyQueryRelevance("arroz", [cooker, rice("Arroz largo fino 1 kg", 1690), onlyCategory, rice("Arroz Gallo 1 kg", 3200)]);
    assert.deepEqual(
      ranked.map((product) => product.id),
      ["Arroz largo fino 1 kg", "Arroz Gallo 1 kg", "olla", "otro"],
    );
    assert.equal(ranked[2]?.unrelated, true);
    assert.equal(ranked[3]?.unrelated, true);
    assert.match(ranked[2]?.alerts?.join(" ") || "", /no entra en el rango/i);
    assert.deepEqual(
      priceSpan(ranked.map((product) => (product.available && !product.unrelated ? product.price : null))),
      { minPrice: 1690, maxPrice: 3200 },
    );
  });
});
