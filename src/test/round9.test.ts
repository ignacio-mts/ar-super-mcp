import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { markUnitPriceOutliers } from "../core/fallback.js";
import { parsePackSize, round2 } from "../core/money.js";
import type { Product, StoreAdapter } from "../core/types.js";
import { mapCotoHit } from "../stores/coto.js";
import { compareSearch, groupOffers } from "../stores/compare.js";
import { intelligentSearchFound, mapVtexProduct } from "../stores/vtex.js";

function expectPack(text: string, amount: number, unit: "kg" | "l" | "m" | "un") {
  const parsed = parsePackSize(text);
  assert.equal(parsed?.unit, unit, text);
  assert.ok(
    parsed != null && Math.abs(parsed.amount - amount) < 1e-6,
    `${text} → ${parsed?.amount}, se esperaba ${amount} ${unit}`,
  );
}

function vtex(
  name: string,
  price: number,
  item: Record<string, unknown> = {},
  extra: Record<string, unknown> = {},
) {
  return mapVtexProduct(
    {
      productId: "1",
      productName: name,
      link: "https://example.test/p",
      categories: ["/Almacén/"],
      ...extra,
      items: [
        {
          itemId: "1",
          ean: "7790000000099",
          measurementUnit: "un",
          unitMultiplier: 1,
          sellers: [
            {
              sellerId: "1",
              commertialOffer: { Price: price, ListPrice: price, AvailableQuantity: 8, IsAvailable: true },
            },
          ],
          ...item,
        },
      ],
    },
    "vea",
  );
}

function coto(name: string, price: number, data: Record<string, unknown> = {}) {
  return mapCotoHit(
    {
      value: name,
      data: {
        id: "prod1",
        price: [{ store: "200", listPrice: price }],
        store_availability: ["200"],
        product_main_ean: "7790000000010",
        ...data,
      },
    },
    "200",
  );
}

function offer(store: string, price: number, unitPrice = price) {
  return {
    store,
    storeName: store,
    query: "yerba",
    products: [
      {
        store,
        id: "1",
        skuId: "1",
        name: "Yerba 1 kg",
        ean: "7790387015317",
        url: "https://example.test/p",
        price,
        listPrice: price,
        currency: "ARS" as const,
        available: true,
        stockReliable: true,
        priceReliable: true,
        promos: [],
        unit: { amount: 1, unit: "kg" as const, pricePerUnit: unitPrice, label: "" },
      },
    ],
  };
}

describe("ronda 9", () => {
  it("parsea packs, cc y gramos sin redondear la cantidad antes", () => {
    const rows: Array<[string, number, "kg" | "l"]> = [
      ["Cerveza Quilmes Clásica Lata 473mlx6", 2.838, "l"],
      ["Cerveza Brahma Chopp Lata 473mlx6", 2.838, "l"],
      ["Cerveza 6x473ml", 2.838, "l"],
      ["Cerveza 6 x 473 ml", 2.838, "l"],
      ["Cerveza x6 473 ml", 2.838, "l"],
      ["Cerveza Quilmes pack x 6 473 ml", 2.838, "l"],
      ["Cerveza Andes Origen 473 ml x 6", 2.838, "l"],
      ["Cerveza Ft Limon 473 Ml Sixpack Brahma", 2.838, "l"],
      ["Pan de Pancho Lactal 210 Grs x 6 Un", 0.21, "kg"],
      ["Pan de Hamburguesa Lactal 210 Grs x 4 Un", 0.21, "kg"],
      ["Pan Lactal Para Panchos 210 G 4 U", 0.84, "kg"],
      ["6 x 210 g", 1.26, "kg"],
      ["pack 6 x 210 g", 1.26, "kg"],
      ["Agua Sin Gas Mineral Villavicencio 2000c", 2, "l"],
      ["Agua Villavicencio Sin Gas 1500c", 1.5, "l"],
      ["Agua de mesa 500cc", 0.5, "l"],
      ["Jugo Baggio 200 cc", 0.2, "l"],
      ["Aceite de oliva 500cm3", 0.5, "l"],
      ["Vinagre de alcohol 1000 cm3", 1, "l"],
      ["Leche entera 1000 ml", 1, "l"],
      ["Lavandina Ayudín 2 l", 2, "l"],
      ["Gaseosa cola 2,25 lts", 2.25, "l"],
      ["Cerveza Quilmes Clásica 473 Cc", 0.473, "l"],
      ["Chocolate Barrita Rocklets Paq 13.5 Grm", 0.0135, "kg"],
      ["Chocolate Lindor Milk Lindt 75 Gr", 0.075, "kg"],
      ["Yerba Mate Suave PLAYADITO 500 Gr", 0.5, "kg"],
      ["Tomate Redondo 500 G", 0.5, "kg"],
      ["Papa 500 G", 0.5, "kg"],
      ["Queso Cremoso Barraza 2 Kg", 2, "kg"],
      ["Pollo Entero Fresco 2.700kg", 2.7, "kg"],
      ["Pollo Fresco x Kg.", 1, "kg"],
      ["Pollo Cuarto Trasero x Kg.", 1, "kg"],
      ["Muslo de pollo xkg", 1, "kg"],
      ["Arroz largo fino 1 kg", 1, "kg"],
      ["Fideos spaghetti 500 grs", 0.5, "kg"],
      ["Café molido La Virginia 250 gramos", 0.25, "kg"],
      ["Manteca La Serenísima 200 g", 0.2, "kg"],
      ["Azúcar Ledesma 1 kilo", 1, "kg"],
      ["Dulce de leche 400 gr", 0.4, "kg"],
      ["Galletitas Oreo 150g", 0.15, "kg"],
      ["Atún al natural 170 g", 0.17, "kg"],
      ["Harina 0000 1 kg", 1, "kg"],
      ["Shampoo Sedal 400 ml", 0.4, "l"],
      ["Detergente Magistral 750ml", 0.75, "l"],
      ["Aceite de girasol Cocinero 900 ml", 0.9, "l"],
      ["Yogur bebible 1 l", 1, "l"],
      ["Cebolla 350 G", 0.35, "kg"],
      ["Milanesa de nalga 800g", 0.8, "kg"],
      ["Gaseosa 6 x 500 ml", 3, "l"],
    ];
    for (const [text, amount, unit] of rows) expectPack(text, amount, unit);
    assert.equal(parsePackSize("pack x 6"), null);
  });

  it("el six-pack de 473 ml sale a unos $5.705 por litro y no a $34.000", () => {
    const quilmes = vtex("Cerveza Quilmes Clásica Lata 473mlx6", 16190);
    assert.equal(quilmes?.price, 16190);
    assert.equal(quilmes?.unit?.unit, "l");
    assert.equal(quilmes?.unit?.amount, 2.838);
    assert.equal(quilmes?.unit?.pricePerUnit, round2(16190 / 2.838));
    assert.ok((quilmes?.unit?.pricePerUnit ?? 0) < 6000);

    const brahma = vtex("Cerveza Brahma Chopp Lata 473mlx6", 17690);
    assert.equal(brahma?.unit?.amount, 2.838);
    assert.equal(brahma?.unit?.pricePerUnit, round2(17690 / 2.838));
    assert.notEqual(brahma?.unit?.pricePerUnit, round2(17690 / 0.473));
  });

  it("x Kg. y el pollo entero no se vuelven a dividir por el unitMultiplier", () => {
    const dia = vtex("Pollo Fresco x Kg.", 4390, { measurementUnit: "kg", unitMultiplier: 3 }, {
      properties: [
        { name: "UnidaddeMedida", values: ["1 Kg"] },
        { name: "PrecioPorUnd", values: ["4390.00"] },
      ],
    });
    assert.equal(dia?.price, 4390);
    assert.equal(dia?.unit?.amount, 1);
    assert.equal(dia?.unit?.pricePerUnit, 4390);
    assert.notEqual(dia?.unit?.pricePerUnit, round2(4390 / 3));

    const menudos = vtex("Pollo Fresco Con Menudos", 3199, { measurementUnit: "kg", unitMultiplier: 2 });
    assert.equal(menudos?.unit?.amount, 1);
    assert.equal(menudos?.unit?.pricePerUnit, 3199);
    assert.equal(menudos?.unit?.specSource, "vtex:measurementUnit");

    const bolsa = vtex("Pollo Refrigerado En Bolsa", 3199, { measurementUnit: "kg", unitMultiplier: 0.5 });
    assert.equal(bolsa?.unit?.amount, 1);
    assert.equal(bolsa?.unit?.pricePerUnit, 3199);

    const chango = vtex(
      "Pollo Entero Fresco 2.700kg",
      3789,
      { measurementUnit: "kg", unitMultiplier: 2.7 },
      {
        properties: [
          { name: "Gramaje factor de conversión", values: ["1"] },
          { name: "Gramaje de unidad de medida", values: ["Kilogramos a 1 Kg"] },
          { name: "Gramaje descripción de medida", values: ["Kilogramos a 1 Kg"] },
          { name: "Gramaje de unidad de consumo", values: ["1"] },
        ],
      },
    );
    assert.equal(chango?.price, 3789);
    assert.equal(chango?.unit?.amount, 1);
    assert.equal(chango?.unit?.pricePerUnit, 3789);
    assert.notEqual(chango?.unit?.pricePerUnit, round2(3789 / 2.7));

    const congelado = vtex("Pollo Entero Congelado 2,700kg", 3789, { measurementUnit: "kg", unitMultiplier: 2.7 });
    assert.equal(congelado?.unit?.amount, 1);
    assert.equal(congelado?.unit?.pricePerUnit, 3789);

    const aguila = vtex(
      "Chocolate en barra Aguila para taza 150 Gr.",
      8870,
      { measurementUnit: "un", unitMultiplier: 1 },
      {
        properties: [
          { name: "UnidaddeMedida", values: ["1 Kg"] },
          { name: "PrecioPorUnd", values: ["59133.33"] },
        ],
      },
    );
    assert.equal(aguila?.unit?.amount, 0.15);
    assert.equal(aguila?.unit?.pricePerUnit, round2(8870 / 0.15));

    const whiskas = vtex(
      "Alimento Humedo Gato Pollo Whiskas 85 Gr.",
      1200,
      { measurementUnit: "un", unitMultiplier: 1 },
      {
        properties: [
          { name: "UnidaddeMedida", values: ["1 Kg"] },
          { name: "PrecioPorUnd", values: ["18458.82"] },
        ],
      },
    );
    assert.equal(whiskas?.unit?.amount, 0.085);
    assert.notEqual(whiskas?.unit?.amount, 1);

    const queso = vtex("Queso Cremoso Barraza 2 Kg", 14999, { measurementUnit: "kg", unitMultiplier: 2 });
    assert.equal(queso?.unit?.amount, 2);
    assert.equal(queso?.unit?.pricePerUnit, 7499.5);
  });

  it("el tomate de 500 g pesable avisa y no se publica como si los 500 g no existieran en silencio", () => {
    const tomate = vtex("Tomate Redondo 500 G", 2799, { measurementUnit: "kg", unitMultiplier: 0.5 });
    assert.equal(tomate?.price, 2799);
    assert.equal(tomate?.unit?.amount, 1);
    assert.equal(tomate?.unit?.pricePerUnit, 2799);
    assert.match(tomate?.alerts?.join(" ") || "", /pesable por kilo/i);
    assert.match(tomate?.alerts?.join(" ") || "", /500 g/);
  });

  it("2000c son 2 litros aunque el formato diga 1 litro, y 13,5 g no se redondea a 0,014 kg", () => {
    const agua = coto("Agua Sin Gas Mineral Villavicencio 2000c", 3200, {
      product_format: "Litro",
      product_format_quantity: 1,
    });
    assert.equal(agua?.price, 3200);
    assert.equal(agua?.unit?.unit, "l");
    assert.equal(agua?.unit?.amount, 2);
    assert.equal(agua?.unit?.pricePerUnit, 1600);

    const chica = coto("Agua Sin Gas Mineral Villavicencio 1500c", 2950, {
      product_format: "Litro",
      product_format_quantity: 1,
    });
    assert.equal(chica?.unit?.amount, 1.5);
    assert.equal(chica?.unit?.pricePerUnit, round2(2950 / 1.5));

    const rocklets = coto("Chocolate Barrita Rocklets Paq 13.5 Grm", 955.99, {
      product_format: "Gramos",
      product_format_quantity: 100,
    });
    assert.equal(rocklets?.price, 955.99);
    assert.equal(rocklets?.unit?.amount, 0.0135);
    assert.notEqual(rocklets?.unit?.amount, 0.014);
    assert.equal(rocklets?.unit?.pricePerUnit, round2(955.99 / 0.0135));
    assert.ok(Math.abs((rocklets?.unit?.pricePerUnit ?? 0) - 70814.07) < 0.02);
    assert.notEqual(rocklets?.unit?.pricePerUnit, round2(955.99 / 0.014));
  });

  it("Gr de Lindor es una unidad, también si el precio por kilo pasa 200.000", () => {
    const lindor = vtex("Chocolate Lindor Milk Lindt 75 Gr", 15350);
    assert.equal(lindor?.unit?.unit, "kg");
    assert.equal(lindor?.unit?.amount, 0.075);
    assert.equal(lindor?.unit?.pricePerUnit, round2(15350 / 0.075));
    assert.ok((lindor?.unit?.pricePerUnit ?? 0) > 200000);
  });

  it("un array vacío de intelligent-search no cuenta como resultado", () => {
    assert.equal(intelligentSearchFound(null), false);
    assert.equal(intelligentSearchFound([]), false);
    assert.equal(intelligentSearchFound([{ store: "carrefour" } as Product]), true);
  });

  it("un precio por unidad a más de 3 veces o menos de un tercio sale del rango y el de góndola queda", () => {
    const product = (pricePerUnit: number, price = pricePerUnit): Product => ({
      store: "vea",
      id: String(pricePerUnit),
      skuId: "1",
      name: "Yerba 1 kg",
      url: "https://example.test/p",
      price,
      listPrice: price,
      currency: "ARS",
      available: true,
      stockReliable: true,
      priceReliable: true,
      promos: [],
      unit: { amount: 1, unit: "kg", pricePerUnit, label: "" },
    });
    const marked = markUnitPriceOutliers([product(3000), product(3200), product(500), product(12000, 11999)]);
    const cheap = marked.find((row) => row.unit?.pricePerUnit === 500);
    const dear = marked.find((row) => row.unit?.pricePerUnit === 12000);
    const mid = marked.find((row) => row.unit?.pricePerUnit === 3200);
    assert.equal(cheap?.outlier, true);
    assert.equal(dear?.outlier, true);
    assert.equal(mid?.outlier, undefined);
    assert.equal(cheap?.price, 500);
    assert.equal(dear?.price, 11999);
    assert.match(cheap?.alerts?.join(" ") || "", /outlier/i);
    const span = marked.filter((row) => row.available && !row.outlier).map((row) => row.price);
    assert.equal(Math.min(...(span as number[])), 3000);
    assert.equal(Math.max(...(span as number[])), 3200);

    const groups = groupOffers([offer("jumbo", 1000), offer("disco", 5000), offer("vea", 5200), offer("dia", 20000, 20000)]);
    const high = groups[0]?.offers.find((row) => row.store === "dia");
    const low = groups[0]?.offers.find((row) => row.store === "jumbo");
    assert.equal(low?.outlier, true);
    assert.equal(high?.outlier, true);
    assert.equal(low?.product.price, 1000);
    assert.equal(high?.product.price, 20000);
    assert.equal(groups[0]?.priceRange?.minPrice, 5000);
    assert.equal(groups[0]?.priceRange?.maxPrice, 5200);
  });

  it("compare pollo no deja que el Whiskas de mascotas fije el mínimo", async () => {
    const chicken = (store: string, price: number, ean: string): Product => ({
      store,
      id: ean,
      skuId: ean,
      name: "Pollo Fresco Con Menudos",
      ean,
      url: "https://example.test/pollo",
      price,
      listPrice: price,
      currency: "ARS",
      available: true,
      stockReliable: true,
      priceReliable: true,
      promos: [],
      categories: ["/Carnicería/Pollo y Pavo/"],
    });
    const whiskas = (store: string): Product => ({
      store,
      id: "whiskas",
      skuId: "whiskas",
      name: "Alimento Whiskas Sabor Pollo 85 g",
      ean: "7790000000085",
      url: "https://example.test/whiskas",
      price: 1500,
      listPrice: 1500,
      currency: "ARS",
      available: true,
      stockReliable: true,
      priceReliable: true,
      promos: [],
      categories: ["/Mascotas/Gatos/Alimento/"],
    });
    const store = (id: string, products: Product[], byEan: Record<string, Product>): StoreAdapter => ({
      id,
      name: id,
      homepage: "https://example.test",
      loginRequiredToBuildCart: false,
      loginRequiredToPay: true,
      limitations: "",
      async search() {
        return { store: id, storeName: id, query: "pollo", products, postalCode: "1425" };
      },
      async getProduct(ean) {
        return byEan[ean] ?? null;
      },
      async listLocations() {
        return [];
      },
    });
    const compared = await compareSearch(
      [
        store("vea", [chicken("vea", 3199, "7790000000001"), whiskas("vea")], {}),
        store("disco", [chicken("disco", 4499, "7790000000003")], { "7790000000085": whiskas("disco") }),
      ],
      "pollo",
      { postalCode: "1425", limit: 5 },
    );
    const pets = compared.groups.flatMap((group) => group.offers).filter((offer) => /whiskas/i.test(offer.product.name));
    assert.ok(pets.length >= 1);
    assert.ok(pets.every((offer) => offer.product.unrelated));
    assert.ok(pets.every((offer) => offer.product.price === 1500));
    assert.equal(compared.priceRange?.minPrice, 3199);
    assert.notEqual(compared.priceRange?.minPrice, 1500);
  });
});
