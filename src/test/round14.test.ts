import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { applyQueryRelevance, markUnitPriceOutliers } from "../core/fallback.js";
import { checkCompare, checkSearch } from "../invariants/check.js";
import { parsePackSize, round2 } from "../core/money.js";
import type { Product, SearchResult } from "../core/types.js";
import { readFixture, replaySearch } from "../harness/tape.js";
import { groupOffers } from "../stores/compare.js";
import { allStores } from "../stores/registry.js";
import { mapVtexProduct } from "../stores/vtex.js";

function vtex(name: string, price: number, extra: Record<string, unknown> = {}, store = "dia") {
  return mapVtexProduct(
    {
      productId: name,
      productName: name,
      link: "https://example.test/p",
      categories: ["/Almacén/"],
      ...extra,
      items: [
        {
          itemId: "1",
          ean: "7790000000141",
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

function priced(partial: Partial<Product> & Pick<Product, "name" | "price">): Product {
  return {
    store: partial.store || "disco",
    id: partial.name,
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

describe("ronda 14", () => {
  it("21 g del nombre gana a UnidaddeMedida 10 g si PrecioPorUnd no cierra", () => {
    const product = vtex("Condimento Sabor al Horno Knorr Tipo Criollo 21 Gr.", 2879, {
      properties: [
        { name: "PrecioPorUnd", values: ["1713.81"] },
        { name: "UnidaddeMedida", values: ["10 Gr"] },
      ],
    });
    assert.equal(product?.unit?.amount, 0.021);
    assert.equal(product?.unit?.unit, "kg");
    assert.equal(product?.unit?.pricePerUnit, round2(2879 / 0.021));
    assert.notEqual(product?.unit?.amount, 0.01);
    assert.match(product?.unit?.specSource || "", /nombre/i);
  });

  it("el gramaje que no coincide con el nombre tampoco pisa el peso, salvo que PrecioPorUnd lo confirme", () => {
    const gramaje = vtex("Condimento Sabor al Horno Knorr Tipo Criollo 21 Gr.", 2879, {
      "Gramaje factor de conversión": ["0.01"],
      "Gramaje de unidad de medida": ["KG"],
    });
    assert.equal(gramaje?.unit?.amount, 0.021);

    const backed = vtex("Condimento Sabor al Horno Knorr Tipo Criollo 21 Gr.", 171.38, {
      properties: [
        { name: "PrecioPorUnd", values: ["17138"] },
        { name: "UnidaddeMedida", values: ["10 Gr"] },
      ],
    });
    assert.equal(backed?.unit?.amount, 0.01);
    assert.match(backed?.unit?.specSource || "", /PrecioPorUnd/);
  });

  it("la cinta de Día pollo publica 21 g para el condimento Knorr", async () => {
    const store = allStores().find((item) => item.id === "dia");
    assert.ok(store);
    const result = await replaySearch(store, readFixture("dia-pollo"));
    const condiment = result.products.find((item) => /condimento sabor al horno knorr/i.test(item.name));
    assert.ok(condiment?.unit);
    assert.equal(condiment?.unit?.amount, 0.021);
    assert.equal(condiment?.unit?.pricePerUnit, round2((condiment?.price || 0) / 0.021));
    const codes = checkSearch(result).map((item) => item.code);
    assert.equal(codes.includes("unit-price-bounds"), false);
    assert.equal(codes.includes("sheet-overrode-name"), false);
  });

  it("el café instantáneo admite más de $200.000/kg y el arroz no", () => {
    const cafe: SearchResult = {
      store: "disco",
      storeName: "Disco",
      query: "cafe",
      products: [
        priced({
          name: "Café Signature Ar 95 Grs Nescafé Gold",
          price: 22405,
          categories: ["/Almacén/Desayuno y Merienda/Cafés/"],
          unit: { amount: 0.095, unit: "kg", pricePerUnit: 235842.11, label: "95 g", specSource: "disco:nombre" },
        }),
      ],
      priceRange: { minPrice: 22405, maxPrice: 22405 },
    };
    assert.equal(checkSearch(cafe).some((item) => item.code === "unit-price-bounds"), false);

    const rice: SearchResult = {
      store: "disco",
      storeName: "Disco",
      query: "arroz",
      products: [
        priced({
          name: "Arroz Largo Fino 1 kg",
          price: 235842,
          categories: ["/Almacén/Arroz/"],
          unit: { amount: 1, unit: "kg", pricePerUnit: 235842, label: "1 kg", specSource: "disco:nombre" },
        }),
      ],
    };
    assert.equal(checkSearch(rice).some((item) => item.code === "unit-price-bounds"), true);

    const tea: SearchResult = {
      store: "changomas",
      storeName: "ChangoMás",
      query: "te",
      products: [
        priced({
          store: "changomas",
          name: "Te Común La Virginia 25saq",
          price: 10000,
          categories: ["/Almacén/Infusiones/Té/"],
          unit: { amount: 0.025, unit: "kg", pricePerUnit: 400000, label: "25 g", specSource: "vtex:gramaje" },
        }),
      ],
    };
    assert.equal(checkSearch(tea).some((item) => item.code === "unit-price-bounds"), false);

    const spice: SearchResult = {
      store: "dia",
      storeName: "Día",
      query: "pollo",
      products: [
        priced({
          store: "dia",
          name: "Condimento Sabor al Horno Knorr Tipo Criollo 21 Gr.",
          price: 2879,
          categories: ["/Almacén/Caldos, Sopas y Puré/Bolsas saborizadoras/"],
          unit: { amount: 0.021, unit: "kg", pricePerUnit: round2(2879 / 0.021), label: "21 g", specSource: "dia:nombre" },
        }),
      ],
    };
    assert.equal(checkSearch(spice).some((item) => item.code === "unit-price-bounds"), false);
  });

  it("1k y 1/2k son kilos, y 500g sigue siendo 500 g", () => {
    assert.equal(parsePackSize("Cafe Molido Torrado CABRALES 1k")?.amount, 1);
    assert.equal(parsePackSize("Cafe Molido Torrado CABRALES 1k")?.unit, "kg");
    assert.equal(parsePackSize("Azucar 1/2k")?.amount, 0.5);
    assert.equal(parsePackSize("Yerba 500g")?.amount, 0.5);
  });

  it("la cinta de Coto café publica 1 kg para Cabrales 1k", async () => {
    const store = allStores().find((item) => item.id === "coto");
    assert.ok(store);
    const result = await replaySearch(store, readFixture("coto-cafe"));
    const cafe = result.products.find((item) => /cabrales 1k/i.test(item.name));
    assert.ok(cafe?.unit);
    assert.equal(cafe?.unit?.amount, 1);
    assert.equal(cafe?.unit?.unit, "kg");
    assert.equal(cafe?.unit?.pricePerUnit, cafe?.price);
  });

  it("4u 95g de un postre usa el gramaje que cierra con 4 × 95 g", () => {
    const chocolate = vtex("Postre Danette Chocolate 4u 95g", 8169, {
      categories: ["/Frescos/Lácteos/Postres y Flanes Frescos/"],
      "Gramaje factor de conversión": ["0,38"],
      "Gramaje de unidad de medida": ["KG"],
      "Gramaje descripción de medida": ["Kilos a 1Kg"],
    });
    assert.equal(chocolate?.unit?.amount, 0.38);
    assert.equal(chocolate?.unit?.pricePerUnit, round2(8169 / 0.38));
    assert.match(chocolate?.unit?.specSource || "", /gramaje/i);
    const ddl = vtex("Postre Danette Dulce De Leche 4u 95g", 8169, {
      "Gramaje factor de conversión": ["0.38"],
      "Gramaje de unidad de medida": ["KG"],
    });
    assert.equal(ddl?.unit?.amount, 0.38);
    const solo = vtex("Postre Danette Chocolate Con Crema 100g", 3139, {
      "Gramaje factor de conversión": ["0,1"],
      "Gramaje de unidad de medida": ["KG"],
    });
    assert.equal(solo?.unit?.amount, 0.1);
  });

  it("x5 108 g queda en 540 g cuando el gramaje de consumo es 540", () => {
    const product = vtex("Galletitas clásicas Traviata x5 108 g", 3450, {
      "Gramaje factor de conversión": ["0.001"],
      "Gramaje de unidad de consumo": ["540.00"],
      "Gramaje de unidad de medida": ["GRM"],
    }, "carrefour");
    assert.equal(product?.unit?.amount, 0.54);
    assert.equal(product?.unit?.pricePerUnit, round2(3450 / 0.54));
    assert.match(product?.unit?.specSource || "", /gramaje/i);
  });

  it("el mismo EAN en otras cadenas corrige 108 g a 540 g y recupera la unidad", () => {
    const ean = "7790040144095";
    const row = (store: string, amount: number, price: number): SearchResult => ({
      store,
      storeName: store,
      query: "galletitas",
      products: [
        priced({
          store,
          name: amount === 0.108 ? "Galletitas clásicas Traviata x5 108 g" : "Galletitas Traviata 540 g",
          ean,
          price,
          unit: { amount, unit: "kg", pricePerUnit: round2(price / amount), label: "", specSource: `${store}:nombre` },
        }),
      ],
    });
    const groups = groupOffers([
      row("carrefour", 0.108, 3450),
      row("jumbo", 0.54, 3897),
      row("disco", 0.54, 3897),
      row("coto", 0.54, 3549),
      row("vea", 0.54, 3600),
      row("changomas", 0.54, 3549),
    ]);
    const group = groups.find((item) => item.ean === ean);
    assert.equal(group?.comparableUnit, "kg");
    const carrefour = group?.offers.find((offer) => offer.store === "carrefour");
    assert.equal(carrefour?.product.unit?.amount, 0.54);
    assert.equal(carrefour?.product.price, 3450);
    assert.match(carrefour?.alert || group?.alerts.join(" ") || "", /consenso|EAN/i);
  });

  it("300 g del nombre gana a una ficha genérica de 1 kg", () => {
    const product = vtex("Arvejas Check 300g", 674.25, {
      "Gramaje factor de conversión": ["1"],
      "Gramaje de unidad de medida": ["KG"],
      "Gramaje descripción de medida": ["Kilogramos a 1Kg"],
    });
    assert.equal(product?.unit?.amount, 0.3);
    assert.equal(product?.unit?.pricePerUnit, round2(674.25 / 0.3));
    assert.match(product?.unit?.specSource || "", /nombre/i);
  });

  it("35 g del nombre gana al redondeo de 10 g y no queda verified", () => {
    const product = vtex("Queso Reggianito Rallado La Serenisima 35 Gr.", 2000, {
      properties: [
        { name: "PrecioPorUnd", values: ["571.43"] },
        { name: "UnidaddeMedida", values: ["10 Gr"] },
      ],
    });
    assert.equal(product?.unit?.amount, 0.035);
    assert.equal(product?.unit?.pricePerUnit, round2(2000 / 0.035));
    assert.match(product?.unit?.specSource || "", /nombre/i);
    assert.notEqual(product?.unit?.confidence, "verified");
    assert.notEqual(product?.specs?.kilograms?.confidence, "verified");
  });

  it("20 x 500 es el bulto: PrecioPorUnd cierra con 500 g", () => {
    const product = vtex("Matarazzo Tallarín N°11 20 x 500 Gr.", 2200, {
      properties: [
        { name: "PrecioPorUnd", values: ["4400.00"] },
        { name: "UnidaddeMedida", values: ["1 Kg"] },
      ],
    });
    assert.equal(product?.unit?.amount, 0.5);
    assert.equal(product?.unit?.pricePerUnit, round2(2200 / 0.5));
    assert.equal(product?.price, 2200);
  });

  it("el EAN del tallarín deja 500 g cuando las otras cadenas no venden el bulto", () => {
    const ean = "7790070336316";
    const row = (store: string, amount: number): SearchResult => ({
      store,
      storeName: store,
      query: "fideos",
      products: [
        priced({
          store,
          name: amount === 10 ? "Matarazzo Tallarín N°11 20 x 500 Gr." : "Fideos Tallarín N°11 500 Grs Matarazzo",
          ean,
          price: 2200,
          unit: { amount, unit: "kg", pricePerUnit: round2(2200 / amount), label: "", specSource: `${store}:nombre` },
        }),
      ],
    });
    const groups = groupOffers([
      row("dia", 10),
      row("disco", 0.5),
      row("jumbo", 0.5),
      row("vea", 0.5),
    ]);
    const group = groups.find((item) => item.ean === ean);
    assert.equal(group?.comparableUnit, "kg");
    assert.equal(group?.offers.find((offer) => offer.store === "dia")?.product.unit?.amount, 0.5);
  });

  it("la Kesitas de 96 g en Snacks de Coto sigue relacionada, y un chip no", () => {
    const row = (name: string, categories: string[]): Product =>
      priced({
        store: "coto",
        name,
        price: 1160,
        categories,
        unit: { amount: 0.096, unit: "kg", pricePerUnit: 12083, label: "96 g" },
      });
    const ranked = applyQueryRelevance("galletitas", [
      row("Galletitas Dulces Oreo 118 g", ["/Desayuno y Merienda/Galletitas/Galletitas dulces/"]),
      row("Galletitas Dulces Melba 360 g", ["/Desayuno y Merienda/Galletitas/Galletitas dulces/"]),
      row("Galletitas Dulces Rumba 100 g", ["/Desayuno y Merienda/Galletitas/Galletitas dulces/"]),
      row("Galletitas Saladas Sabor Queso Traviata 96g", ["/Almacén/Snacks/Snacks Especiales/", "/Almacén/Snacks/", "/Almacén/"]),
      row("Chips Galletitas Snacks Sabor Queso 100 Grs", ["/Almacén/Snacks/Snacks/"]),
    ]);
    assert.equal(ranked.find((item) => /traviata 96g/i.test(item.name))?.unrelated, undefined);
    assert.equal(ranked.find((item) => /chips/i.test(item.name))?.unrelated, true);
  });

  it("el atún a menos de 3 veces la mediana no es outlier, y el aceite de oliva no se mide contra el girasol", () => {
    const tuna = (name: string, price: number, amount: number): Product =>
      priced({
        store: "changomas",
        name,
        price,
        categories: ["/Almacén/Conservas y Enlatados/Conservas/"],
        unit: { amount, unit: "kg", pricePerUnit: round2(price / amount), label: "" },
      });
    const marked = markUnitPriceOutliers(
      [
        tuna("Lomitos De Atún Check Al Natural 170 G", 2799, 0.17),
        tuna("Lomitos De Atún Check En Aceite Y Agua 170 G", 2799, 0.17),
        tuna("Atún Aliada Desmenuzado Al Natural 170g", 1599, 0.17),
        tuna("Lomitos De Atún Check Al Natural 80 G 3 U", 5999, 0.24),
        tuna("Atún Aliada Desmenuzado En Aceite Y Agua 170g", 1599, 0.17),
        tuna("Lomitos De Atún Check En Aceite Y Agua 240 G 3u", 5999, 0.24),
        tuna("Atún Lomito La Campagnola 170g", 4851.75, 0.17),
      ],
      "atun",
    );
    assert.equal(marked.find((item) => /campagnola/i.test(item.name))?.outlier, undefined);

    const oil = (name: string, price: number, amount: number, unit: "kg" | "l"): Product =>
      priced({
        store: "dia",
        name,
        price,
        categories: ["/Almacén/Aceites y Aderezos/Aceites/"],
        unit: { amount, unit, pricePerUnit: round2(price / amount), label: "" },
      });
    const oils = markUnitPriceOutliers(
      [
        oil("Aceite de Girasol Dia 1,5 Lt.", 3995, 1.5, "l"),
        oil("Aceite de Girasol Dia 900 Ml.", 3750, 0.9, "l"),
        oil("Aceite Oliva Extra Virgen Clásico Envase de Vidrio Dia 500 Ml.", 12900, 0.5, "l"),
        oil("Aceite de Girasol Natura 1,5 Lt.", 7460, 1.5, "l"),
        oil("Aceite de Girasol Pureza 1,5 Lt.", 6250, 1.5, "l"),
        oil("Aceite Mezcla Girasol y Oliva Botella Pet Dia 500 Ml.", 5401, 0.5, "l"),
      ],
      "aceite",
    );
    assert.equal(oils.find((item) => /extra virgen/i.test(item.name))?.outlier, undefined);
  });

  it("un grupo de yamaní que coincide en cuatro cadenas no es outlier contra el largo fino", () => {
    const ean = "7791120099762";
    const rice = (store: string, name: string, price: number, amount: number, id = ean): SearchResult => ({
      store,
      storeName: store,
      query: "arroz",
      products: [
        priced({
          store,
          name,
          ean: id,
          price,
          categories: ["/Almacén/Arroz/"],
          unit: { amount, unit: "kg", pricePerUnit: round2(price / amount), label: "" },
        }),
      ],
    });
    const groups = groupOffers([
      rice("jumbo", "Arroz Yamani 500 Grs Molinos Ala", 3900, 0.5),
      rice("disco", "Arroz Yamani 500 Grs Molinos Ala", 3700, 0.5),
      rice("vea", "Arroz Yamaní Integral 500 g", 3559, 0.5),
      rice("carrefour", "Arroz Yamaní 500 g", 3800, 0.5),
      rice("dia", "Arroz Largo Fino 1 Kg", 1750, 1, "7790000001001"),
      rice("changomas", "Arroz Largo Fino 1 Kg", 1900, 1, "7790000001002"),
      rice("coto", "Arroz Largo Fino 1 Kg", 2100, 1, "7790000001003"),
    ]);
    const yamani = groups.find((group) => group.ean === ean);
    assert.equal(yamani?.offers.some((offer) => offer.outlier), false);
  });

  it("1 g con un precio alto no publica $/kg; el consenso del EAN lo reemplaza por 80 g", () => {
    const tiny = priced({
      store: "coto",
      name: "Queso En Hebras Cuatro Quesos La Paulina Bol 1 Grm",
      price: 2949,
      categories: ["/Frescos/Quesos/"],
      unit: { amount: 0.001, unit: "kg", pricePerUnit: 2949000, label: "1 g", specSource: "coto:nombre" },
    });
    const flagged = checkSearch({ store: "coto", storeName: "Coto", query: "queso", products: [tiny] });
    assert.ok(flagged.some((item) => item.code === "tiny-food-size"));

    const ean = "7790398100080";
    const row = (store: string, amount: number | undefined): SearchResult => ({
      store,
      storeName: store,
      query: "queso",
      products: [
        priced({
          store,
          name: amount === 0.001 ? "Queso En Hebras Cuatro Quesos La Paulina Bol 1 Grm" : "Queso En Hebras La Paulina 80 g",
          ean,
          price: 2949,
          categories: ["/Frescos/Quesos/"],
          ...(amount
            ? { unit: { amount, unit: "kg" as const, pricePerUnit: round2(2949 / amount), label: "", specSource: `${store}:nombre` } }
            : {}),
        }),
      ],
    });
    const groups = groupOffers([
      row("coto", 0.001),
      row("jumbo", 0.08),
      row("disco", 0.08),
      row("vea", 0.08),
    ]);
    const group = groups.find((item) => item.ean === ean);
    assert.equal(group?.offers.find((offer) => offer.store === "coto")?.product.unit?.amount, 0.08);
    assert.equal(group?.comparableUnit, "kg");
    const codes = checkCompare("queso", groups, groups[0]?.priceRange ?? null).map((item) => item.code);
    assert.equal(codes.includes("ean-size-diverges"), false);
  });

  it("1 LT de la ficha con PrecioPorUnd cerca del precio no pisa 1,5 L del nombre", () => {
    const product = vtex("Aceite de Girasol Dia 1,5 Lt.", 3995, {
      properties: [
        { name: "PrecioPorUnd", values: ["3830.00"] },
        { name: "UnidaddeMedida", values: ["1 LT"] },
      ],
    });
    assert.equal(product?.unit?.amount, 1.5);
    assert.equal(product?.unit?.unit, "l");
    assert.match(product?.unit?.specSource || "", /nombre/i);
  });
});
