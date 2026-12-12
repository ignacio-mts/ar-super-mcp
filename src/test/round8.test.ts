import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { applyQueryRelevance, relevantToQuery, searchWithFallback } from "../core/fallback.js";
import { parsePackSize, priceSpan } from "../core/money.js";
import { resolveProductWithPeers } from "../core/specs.js";
import { mapCotoHit } from "../stores/coto.js";
import { mapVtexProduct } from "../stores/vtex.js";
import type { Product } from "../core/types.js";

function vtex(
  name: string,
  price: number,
  measurement: { measurementUnit?: string; unitMultiplier?: number; sellingUnit?: string; priceUnit?: string },
  extra?: Record<string, unknown>,
) {
  return mapVtexProduct(
    {
      productId: name,
      productName: name,
      brand: "Cuisine & Co",
      ...extra,
      items: [
        {
          itemId: "1",
          ean: "7790000000202",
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
    "jumbo",
  );
}

function row(partial: Partial<Product> & Pick<Product, "name" | "price">): Product {
  return {
    store: "dia",
    id: partial.id || partial.name,
    skuId: "1",
    url: "https://example.test/p",
    listPrice: partial.price,
    currency: "ARS",
    available: true,
    stockReliable: true,
    promos: [],
    ...partial,
  };
}

describe("ronda 8", () => {
  it("un pesable o un corte aprox se publica por kilo, y si no se sabe no se inventa", () => {
    const aprox = vtex("Jamon Cocido Aprox 200 Grs Cuisine & Co", 35900, { measurementUnit: "kg", unitMultiplier: 0.2 });
    assert.equal(aprox?.unit?.unit, "kg");
    assert.equal(aprox?.unit?.amount, 1);
    assert.equal(aprox?.unit?.pricePerUnit, 35900);
    assert.equal(aprox?.unit?.specSource, "vtex:measurementUnit");
    assert.equal(aprox?.specs?.kilograms?.value, 1);

    const withoutWord = vtex("Jamon Cocido 200 Grs Cuisine & Co", 50500, { measurementUnit: "kg", unitMultiplier: 0.2 });
    assert.equal(withoutWord?.unit?.amount, 1);
    assert.equal(withoutWord?.unit?.pricePerUnit, 50500);
    assert.equal(withoutWord?.price, 50500);

    const bySellingUnit = vtex("Jamon Cocido 200 Grs Cuisine & Co", 43900, {
      measurementUnit: "un",
      unitMultiplier: 1,
      sellingUnit: "kg",
    });
    assert.equal(bySellingUnit?.unit?.amount, 1);
    assert.equal(bySellingUnit?.unit?.pricePerUnit, 43900);
    assert.equal(bySellingUnit?.unit?.specSource, "vtex:measurementUnit");

    const aproxOnly = vtex("Jamon Cocido Aprox 200 Grs Cuisine & Co", 30900, { measurementUnit: "un", unitMultiplier: 1 });
    assert.equal(aproxOnly?.unit?.amount, 1);
    assert.equal(aproxOnly?.unit?.specSource, "nombre:aprox");
    assert.equal(aproxOnly?.unit?.pricePerUnit, 30900);

    const unknown = vtex("Jamon Cocido 200 Grs Cuisine & Co", 50500, { measurementUnit: "un", unitMultiplier: 1 });
    assert.equal(unknown?.unit, undefined);
    assert.equal(unknown?.specs?.kilograms, undefined);
    assert.match(unknown?.alerts?.join(" ") || "", /no se inventa/i);

    const pack = vtex("Carne Picada de Cerdo 500 Grs", 4500, { measurementUnit: "un", unitMultiplier: 1 });
    assert.equal(pack?.unit?.unit, "kg");
    assert.equal(pack?.unit?.amount, 0.5);
    assert.equal(pack?.unit?.pricePerUnit, 9000);

    const kept = resolveProductWithPeers(withoutWord!, [], []);
    assert.equal(kept.unit?.amount, 1);
    assert.equal(kept.unit?.pricePerUnit, 50500);
  });

  it("peso x N unidades es el paquete; N x peso sí se multiplica", () => {
    assert.deepEqual(parsePackSize("Pan de Pancho Lactal 210 Grs x 6 Un"), { amount: 0.21, unit: "kg" });
    assert.deepEqual(parsePackSize("Pan de Hamburguesa Lactal 210 Grs x 4 Un"), { amount: 0.21, unit: "kg" });
    // "210 G 4 U" es el peso del paquete. Solo "6 x 210 g" (el número va antes) se multiplica.
    assert.deepEqual(parsePackSize("Pan Lactal Para Panchos 210 G 4 U"), { amount: 0.21, unit: "kg" });
    assert.deepEqual(parsePackSize("6 x 210 g"), { amount: 1.26, unit: "kg" });
    assert.deepEqual(parsePackSize("pack 6 x 210 g"), { amount: 1.26, unit: "kg" });

    const pancho = vtex("Pan de Pancho Lactal 210 Grs x 6 Un", 2950, { measurementUnit: "un", unitMultiplier: 1 });
    assert.equal(pancho?.unit?.amount, 0.21);
    assert.equal(pancho?.unit?.unit, "kg");
    assert.equal(pancho?.unit?.pricePerUnit, 14047.62);
    const burger = vtex("Pan de Hamburguesa Lactal 210 Grs x 4 Un", 2450, { measurementUnit: "un", unitMultiplier: 1 });
    assert.equal(burger?.unit?.amount, 0.21);
    assert.notEqual(burger?.unit?.amount, 0.84);
  });

  it("el respaldo genérico conserva todos los términos y no depende de una lista de marcas", async () => {
    const calls: string[] = [];
    const found = await searchWithFallback("pan lactal", 6, async (text) => {
      calls.push(text);
      if (text !== "pan lactales") return [];
      return [
        row({ name: "Pan Blanco Lactal 315 grs", price: 2500, store: "carrefour" }),
        row({ name: "Molde para pan", price: 8000, store: "carrefour" }),
      ];
    });
    assert.equal(found.matchedVia, "variant");
    assert.equal(found.fallbackQuery, "pan lactales");
    assert.deepEqual(
      found.products.map((product) => product.name),
      ["Pan Blanco Lactal 315 grs"],
    );
    assert.equal(calls.includes("Bimbo"), false);
    assert.equal(calls.includes("Lactal"), false);

    const meat = await searchWithFallback("carne picada", 4, async (text) => {
      if (text !== "carne picadas") return [];
      return [
        row({
          name: "Picada especial de Novillito x kg",
          price: 8900,
          store: "carrefour",
          categories: ["/Carnes y pescados/Carne vacuna/"],
        }),
        row({ name: "Cebolla picada", price: 900, store: "carrefour", categories: ["/Frutas y Verduras/Verduras/"] }),
      ];
    });
    assert.equal(meat.matchedVia, "variant");
    assert.equal(meat.fallbackQuery, "carne picadas");
    assert.deepEqual(
      meat.products.map((product) => product.name),
      ["Picada especial de Novillito x kg"],
    );
    assert.equal(relevantToQuery(meat.products[0]!, "carne picada"), true);
  });

  it("otra categoría queda afuera del rango: mascotas, golosinas, fiambres, paté y verdura", () => {
    const picada = row({
      name: "Carne picada especial",
      price: 8900,
      categories: ["/Carnicería/Carne vacuna/"],
    });
    const pedigree = row({
      name: "Snack Tasty Bite Carne Pedigree 40 Gr",
      price: 1479,
      categories: ["/Almacén/Picadas/Snacks/"],
    });
    const salami = row({
      name: "Salamín picado fino Lario 130 g",
      price: 3200,
      store: "coto",
      categories: ["/Frescos/Fiambres/Salame/"],
    });
    const pate = row({
      name: "Paté de Foie Coto 100 g",
      price: 1250,
      store: "coto",
      categories: ["/Almacén/Conservas/Paté y Picadillo/"],
    });
    const onion = row({
      name: "Cebolla Picada",
      price: 800,
      store: "disco",
      categories: ["/Frutas y Verduras/Verduras/"],
    });
    const ranked = applyQueryRelevance("carne picada", [pedigree, picada, salami, pate, onion]);
    assert.equal(ranked[0]?.name, "Carne picada especial");
    assert.equal(ranked[0]?.unrelated, undefined);
    for (const name of [pedigree.name, salami.name, pate.name, onion.name]) {
      const product = ranked.find((item) => item.name === name);
      assert.equal(product?.unrelated, true, name);
    }
    assert.deepEqual(
      priceSpan(ranked.map((product) => (product.available && !product.unrelated ? product.price : null))),
      { minPrice: 8900, maxPrice: 8900 },
    );

    const eggs = applyQueryRelevance("huevos", [
      row({ name: "Huevo de Pascua Biznikke 100 Gr", price: 4995, categories: ["/Almacén/Golosinas y Alfajores/Chocolates/"] }),
      row({ name: "Huevo Blanco Grande 12 Ud", price: 3490, categories: ["/Frutas y Verduras/Huevos/"] }),
      row({ name: "Huevo Santa Rita 12 Ud", price: 4100, categories: ["/Frutas y Verduras/Huevos/"] }),
    ]);
    assert.equal(eggs.find((product) => /pascua/i.test(product.name))?.unrelated, true);
    assert.deepEqual(
      priceSpan(eggs.map((product) => (product.available && !product.unrelated ? product.price : null))),
      { minPrice: 3490, maxPrice: 4100 },
    );
  });

  it("el fallback de arroz integral no suelta el integral", async () => {
    const mixed = [
      row({ name: "Arroz parboil Gallo 1 kg", price: 1600, store: "carrefour", categories: ["/Almacén/Arroz y legumbres/Arroz/"] }),
      row({ name: "Arroz largo fino Gallo 1 kg", price: 1700, store: "carrefour", categories: ["/Almacén/Arroz y legumbres/Arroz/"] }),
      row({
        name: "Arroz integral Gallo en bolsa 500 g",
        price: 2200,
        store: "carrefour",
        categories: ["/Almacén/Arroz y legumbres/Arroz/"],
      }),
      row({
        name: "Arroz integral Molinos Ala 1 kg",
        price: 2400,
        store: "carrefour",
        categories: ["/Almacén/Arroz y legumbres/Arroz/"],
      }),
      row({
        name: "Galletas de arroz 150 g",
        price: 900,
        store: "carrefour",
        categories: ["/Almacén/Galletitas/Galletas de arroz/"],
      }),
      row({
        name: "Tostadas de arroz integrales 150 g",
        price: 1100,
        store: "carrefour",
        categories: ["/Almacén/Galletitas/Galletas de arroz/"],
      }),
    ];
    const byPlural = await searchWithFallback("arroz integral", 8, async (text) => (text === "arroz integrales" ? mixed : []));
    assert.equal(byPlural.matchedVia, "variant");
    assert.equal(byPlural.fallbackQuery, "arroz integrales");
    assert.ok(byPlural.products.length >= 1);
    assert.ok(byPlural.products.every((product) => /arroz/i.test(product.name) && /integral/i.test(product.name)));
    assert.equal(byPlural.products.some((product) => /parboil|largo fino|galletas de arroz/i.test(product.name)), false);

    const ranked = applyQueryRelevance("arroz integral", byPlural.products);
    const toast = ranked.find((product) => /tostadas/i.test(product.name));
    assert.equal(toast?.unrelated, true);
    assert.deepEqual(
      priceSpan(ranked.map((product) => (product.available && !product.unrelated ? product.price : null))),
      { minPrice: 2200, maxPrice: 2400 },
    );

    const byBrand = await searchWithFallback("arroz integral", 6, async (text) => (text === "Gallo" ? mixed : []));
    assert.equal(byBrand.matchedVia, "brand");
    assert.ok(byBrand.products.every((product) => /integral/i.test(product.name)));
    assert.equal(byBrand.products.some((product) => /parboil|largo fino|galletas de arroz/i.test(product.name)), false);
  });

  it("Coto guarda el árbol de categorías y un aprox también es por kilo", () => {
    const picada = mapCotoHit(
      {
        value: "Picada Especial",
        data: {
          id: "prod9",
          sku_id: "sku9",
          product_list_price: 8999,
          store_availability: ["200"],
          price: [{ store: "200", listPrice: 8999, priceWithoutTax: 7400 }],
          groups: [
            {
              display_name: "Bovinos",
              path_list: [
                { display_name: "Categorias" },
                { display_name: "Frescos" },
                { display_name: "Carniceria" },
                { display_name: "Carnes" },
              ],
            },
          ],
        },
      },
      "200",
    );
    assert.match(picada?.categories?.[0] || "", /Frescos\/Carniceria\/Carnes\/Bovinos/);

    const ham = mapCotoHit(
      {
        value: "Jamon Cocido Aprox 200 Grs Cuisine & Co",
        data: {
          id: "prod8",
          sku_id: "sku8",
          product_list_price: 31900,
          store_availability: ["200"],
          price: [{ store: "200", listPrice: 31900, priceWithoutTax: 26000 }],
        },
      },
      "200",
    );
    assert.equal(ham?.unit?.amount, 1);
    assert.equal(ham?.unit?.pricePerUnit, 31900);
    assert.equal(ham?.unit?.specSource, "nombre:aprox");
  });
});
