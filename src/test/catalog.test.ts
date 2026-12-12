import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { compareSearch, groupOffers } from "../stores/compare.js";
import { mapCotoHit } from "../stores/coto.js";
import { mapVtexProduct, unlistedCatalogProduct } from "../stores/vtex.js";
import type { Product, SearchResult, StoreAdapter } from "../core/types.js";

describe("mapeo de catálogo", () => {
  it("mapea un producto VTEX con lista inflada y teaser", () => {
    const product = mapVtexProduct(
      {
        productId: "394453",
        productName: "Leche Uat La Serenisima 1 - 1 Lt",
        brand: "LA SERENISIMA",
        link: "https://www.jumbo.com.ar/leche-uat-la-serenisima-1-1-lt/p",
        items: [
          {
            itemId: "392452",
            ean: "7790742363107",
            measurementUnit: "un",
            unitMultiplier: 1,
            images: [{ imageUrl: "https://example.test/leche.jpg" }],
            sellers: [
              {
                sellerId: "1",
                sellerName: "Jumbo Argentina IO",
                commertialOffer: {
                  Price: 3031,
                  ListPrice: 303100,
                  AvailableQuantity: 99999,
                  IsAvailable: true,
                  Teasers: [],
                },
              },
            ],
          },
        ],
      },
      "jumbo",
    );
    assert.equal(product?.price, 3031);
    assert.equal(product?.listPrice, 3031);
    assert.equal(product?.ean, "7790742363107");
    assert.equal(product?.unit?.unit, "l");
    assert.equal(product?.unit?.pricePerUnit, 3031);
    assert.equal(product?.stockReliable, false);
  });

  it("usa el gramaje de ChangoMás", () => {
    const product = mapVtexProduct(
      {
        productId: "1",
        productName: "Dulce De Leche La Serenísima Aireado 300g",
        link: "https://www.masonline.com.ar/dulce/p",
        "Gramaje factor de conversión": ["0,3"],
        "Gramaje de unidad de medida": ["KG"],
        items: [
          {
            itemId: "9",
            ean: "7790742624901",
            measurementUnit: "un",
            unitMultiplier: 1,
            sellers: [{ sellerId: "1", commertialOffer: { Price: 4999, ListPrice: 4999, AvailableQuantity: 12, IsAvailable: true } }],
          },
        ],
      },
      "changomas",
    );
    assert.equal(product?.unit?.amount, 0.3);
    assert.equal(product?.unit?.unit, "kg");
    assert.equal(product?.stock, 12);
    assert.equal(product?.stockReliable, true);
  });

  it("mapea Coto con sucursal 200 y 2x1", () => {
    const product = mapCotoHit(
      {
        value: "Helado COTO Dulce De Leche Pot 500 Grm",
        data: {
          id: "prod00999999",
          sku_id: "sku00999999",
          sku_plu: 999999,
          url: "_/R-00999999-00999999-200",
          product_brand: "COTO",
          product_main_ean: "7790000000001",
          product_list_price: 13000,
          product_format: "Gramos",
          product_format_quantity: 500,
          store_availability: ["200", "056"],
          price: [{ store: "200", listPrice: 13000 }, { store: "056", listPrice: 12000 }],
          image_url: "https://static.cotodigital3.com.ar/x.jpg",
          discounts: [
            {
              takingText: "Llevando 2",
              discountText: "2x1",
              discountPrice: "$6500.00",
              regularPriceText: "Precio Contado: $13000",
            },
          ],
        },
      },
      "200",
    );
    assert.equal(product?.price, 13000);
    assert.equal(product?.url, "https://www.coto.com.ar/productos/_/R-00999999-00999999-200");
    assert.equal(product?.unit?.unit, "kg");
    assert.equal(product?.unit?.amount, 0.5);
    assert.equal(product?.promos[0]?.kind, "quantity");
    assert.equal(product?.available, true);
  });

  it("agrupa por EAN y elige el menor precio por litro", () => {
    const leche = (store: string, price: number): SearchResult => ({
      store,
      storeName: store,
      query: "leche",
      products: [
        {
          store,
          id: "1",
          skuId: "1",
          name: "Leche 1 l",
          ean: "7790742363107",
          url: "https://example.test/p",
          price,
          listPrice: price,
          currency: "ARS",
          available: true,
          stockReliable: true,
          promos: [],
          unit: { amount: 1, unit: "l", pricePerUnit: price, label: "" },
        },
      ],
    });
    const groups = groupOffers([leche("jumbo", 3031), leche("vea", 2990), leche("carrefour", 2800)]);
    assert.equal(groups.length, 1);
    assert.equal(groups[0]?.cheapest?.store, "carrefour");
    assert.equal(groups[0]?.comparableUnit, "l");
    assert.equal(groups[0]?.offers[0]?.store, "carrefour");
  });

  it("Coto sin store_availability no queda disponible ni confiable", () => {
    const product = mapCotoHit(
      {
        value: "Leche Entera Clasica LA SERENISIMA Larga Vida 1l",
        data: {
          id: "prod00509752",
          sku_id: "sku00509752",
          product_main_ean: "7790742357007",
          product_list_price: 282.98,
          store_availability: [],
          price: [{ store: "200", listPrice: 282.98, formatPrice: 282.98, priceWithoutTax: null }],
        },
      },
      "200",
    );
    assert.equal(product?.available, false);
    assert.equal(product?.stock, 0);
    assert.equal(product?.stockReliable, true);
    assert.equal(product?.priceReliable, false);
    assert.equal(product?.price, null);
    assert.equal(product?.listPrice, null);
    assert.deepEqual(product?.availableStoreIds, []);
  });

  it("prefiere el priceRange de Jumbo cuando el Price del seller está viejo", () => {
    const product = mapVtexProduct(
      {
        productId: "315290",
        productName: "Yerba Mate 4flex Mañanita 1 Kg",
        brand: "Mañanita",
        link: "/yerba-mate-4flex-mananita-1-kg/p",
        priceRange: {
          sellingPrice: { highPrice: 6100, lowPrice: 6100 },
          listPrice: { highPrice: 504132, lowPrice: 504132 },
        },
        items: [
          {
            itemId: "314524",
            ean: "7790387015317",
            measurementUnit: "un",
            unitMultiplier: 1,
            sellers: [
              {
                sellerId: "1",
                sellerName: "Jumbo Argentina IO",
                commertialOffer: {
                  Price: 2899,
                  ListPrice: 239587,
                  AvailableQuantity: 99999,
                  IsAvailable: true,
                  Teasers: [],
                },
              },
            ],
          },
        ],
      },
      "jumbo",
    );
    assert.equal(product?.price, 6100);
    assert.equal(product?.listPrice, 6100);
    assert.equal(product?.ean, "7790387015317");
    assert.equal(product?.unit?.amount, 1);
    assert.equal(product?.unit?.unit, "kg");
    assert.equal(product?.skuId, "314524");
    assert.equal(product?.priceSource?.source, "priceRange");
    assert.equal(product?.priceSource?.sellingPrice, 6100);
    assert.equal(product?.priceSource?.offerPrice, 2899);
  });

  it("usa el gramaje en metros cuando el nombre solo trae el rollo", () => {
    const product = mapVtexProduct(
      {
        productId: "1",
        productName: "Papel Higiénico Elegante Blanco Max 80mts",
        link: "https://www.masonline.com.ar/papel/p",
        "Gramaje factor de conversión": ["320"],
        "Gramaje de unidad de medida": ["M"],
        "Gramaje de unidad de consumo": ["1"],
        items: [
          {
            itemId: "2",
            ean: "7793344904228",
            measurementUnit: "un",
            unitMultiplier: 1,
            sellers: [{ sellerId: "1", commertialOffer: { Price: 5600, ListPrice: 5600, AvailableQuantity: 6, IsAvailable: true } }],
          },
        ],
      },
      "changomas",
    );
    assert.equal(product?.unit?.amount, 320);
    assert.equal(product?.unit?.rolls, 4);
    assert.equal(product?.unit?.metersPerRoll, 80);
    assert.equal(product?.unit?.pricePerUnit, 17.5);
    assert.equal(product?.unit?.pricePerRoll, 1400);

    const fromSearch = mapVtexProduct(
      {
        productId: "1",
        productName: "Papel Higiénico Elegante Blanco Max 80mts",
        properties: [
          { name: "Gramaje factor de conversión", values: ["320"] },
          { name: "Gramaje de unidad de medida", values: ["M"] },
          { name: "Gramaje de unidad de consumo", values: ["1"] },
        ],
        items: [
          {
            itemId: "2",
            ean: "7793344904228",
            sellers: [{ sellerId: "1", commertialOffer: { Price: 5599, ListPrice: 5599, AvailableQuantity: 4, IsAvailable: true } }],
          },
        ],
      },
      "changomas",
    );
    assert.equal(fromSearch?.unit?.amount, 320);
    assert.equal(fromSearch?.unit?.rolls, 4);
    assert.equal(fromSearch?.unit?.pricePerUnit, 17.5);
  });

  it("Elegante 4u publica rollos y precio por rollo junto con los metros de la ficha", () => {
    const product = mapVtexProduct(
      {
        productId: "4",
        productName: "Papel Higienico Elegante Blanco Hoja Simple 4u",
        brand: "Elegante",
        properties: [
          { name: "Gramaje factor de conversión", values: ["120"] },
          { name: "Gramaje de unidad de medida", values: ["M"] },
        ],
        items: [
          {
            itemId: "4",
            ean: "7793344904143",
            sellers: [{ sellerId: "1", commertialOffer: { Price: 2669, ListPrice: 2669, AvailableQuantity: 6, IsAvailable: true } }],
          },
        ],
      },
      "changomas",
    );
    assert.equal(product?.unit?.amount, 120);
    assert.equal(product?.unit?.rolls, 4);
    assert.equal(product?.unit?.metersPerRoll, 30);
    assert.equal(product?.unit?.pricePerRoll, 667.25);
    assert.equal(product?.specs?.meters?.confidence, "verified");
    assert.equal(product?.priceRange?.sellingPrice.lowPrice, 2669);
  });

  it("normaliza el listPrice en centavos de Vea Fresh y completa priceRange nulo", () => {
    const fresh = mapVtexProduct(
      {
        productId: "f",
        productName: "Papel Higiénico Fresh Hoja Simple 30 Mts x 4 Un Higienol",
        priceRange: {
          sellingPrice: { highPrice: 2590, lowPrice: 2590 },
          listPrice: { highPrice: 214050, lowPrice: 214050 },
        },
        items: [
          {
            itemId: "f",
            ean: "7790250054321",
            sellers: [{ sellerId: "1", commertialOffer: { Price: 2290, ListPrice: 189256, AvailableQuantity: 8, IsAvailable: true } }],
          },
        ],
      },
      "vea",
    );
    assert.equal(fresh?.price, 2590);
    assert.equal(fresh?.listPrice, 2590);
    assert.equal(fresh?.priceSource?.listPrice, 2590);
    assert.equal(fresh?.priceSource?.offerListPrice, 2290);
    assert.equal(fresh?.priceRange?.sellingPrice.lowPrice, 2590);
    assert.equal(fresh?.priceRange?.listPrice.lowPrice, 2590);
    const empty = mapVtexProduct(
      {
        productId: "e",
        productName: "Arroz 1 kg",
        priceRange: null,
        items: [
          {
            itemId: "e",
            sellers: [{ sellerId: "1", commertialOffer: { Price: 2500, ListPrice: 2500, AvailableQuantity: 3, IsAvailable: true } }],
          },
        ],
      },
      "dia",
    );
    assert.equal(empty?.priceSource?.source, "commercialOffer");
    assert.equal(empty?.priceRange?.sellingPrice.lowPrice, 2500);
    assert.equal(empty?.priceRange?.listPrice.lowPrice, 2500);
  });

  it("un ítem sin stock no se vende, y otro ítem con stock sí", () => {
    const product = mapVtexProduct(
      {
        productId: "9",
        productName: "Leche 1 l",
        items: [
          {
            itemId: "1",
            ean: "7790742357007",
            sellers: [
              { sellerId: "1", commertialOffer: { Price: 406.41, ListPrice: 33588, AvailableQuantity: 0, IsAvailable: false } },
            ],
          },
          {
            itemId: "2",
            ean: "7790742363107",
            sellers: [{ sellerId: "1", commertialOffer: { Price: 3031, ListPrice: 3031, AvailableQuantity: 8, IsAvailable: true } }],
          },
        ],
      },
      "vea",
    );
    assert.equal(product?.skuId, "2");
    assert.equal(product?.available, true);
    assert.equal(product?.price, 3031);
    const gone = mapVtexProduct(
      {
        productId: "9",
        productName: "Leche Uat Entera Ls 3carton 1l",
        items: [
          {
            itemId: "322157",
            ean: "7790742357007",
            sellers: [
              {
                sellerId: "1",
                sellerName: "Vea Argentina",
                commertialOffer: { Price: 406.41, ListPrice: 33588, AvailableQuantity: 0, IsAvailable: false },
              },
            ],
          },
        ],
      },
      "vea",
      undefined,
      "7790742357007",
    );
    assert.equal(gone?.available, false);
    assert.equal(gone?.stock, 0);
    const unlisted = unlistedCatalogProduct({
      ...(gone as NonNullable<typeof gone>),
      available: true,
      priceReliable: true,
      stockReliable: false,
    });
    assert.equal(unlisted.available, false);
    assert.equal(unlisted.priceReliable, false);
    assert.equal(unlisted.price, null);
    assert.equal(unlisted.listPrice, null);
    assert.match(unlisted.alerts?.join(" ") || "", /catálogo viejo/);
  });

  it("arma una promo precio_rebajado cuando la lista es mayor que la venta", () => {
    const dia = mapVtexProduct(
      {
        productId: "1",
        productName: "Leche Protein La Serenisima 1 Lt.",
        link: "https://diaonline.supermercadosdia.com.ar/leche/p",
        items: [
          {
            itemId: "2",
            ean: "7790742358608",
            sellers: [
              { sellerId: "1", commertialOffer: { Price: 2430, ListPrice: 3245, AvailableQuantity: 20, IsAvailable: true, Teasers: [] } },
            ],
          },
        ],
      },
      "dia",
    );
    assert.equal(dia?.price, 2430);
    assert.equal(dia?.listPrice, 3245);
    assert.equal(dia?.promos[0]?.kind, "precio_rebajado");
    assert.equal(dia?.promos[0]?.percentOff, 25.12);
    assert.equal(dia?.bestEffectivePrice, 2430);

    const chango = mapVtexProduct(
      {
        productId: "9",
        productName: "Yerba Mate Canarias Serena 1 Kg",
        link: "https://www.masonline.com.ar/canarias/p",
        items: [
          {
            itemId: "8",
            ean: "7730304281601",
            sellers: [
              {
                sellerId: "1",
                commertialOffer: { Price: 12235.3, ListPrice: 17479, AvailableQuantity: 4, IsAvailable: true, Teasers: [] },
              },
            ],
          },
        ],
      },
      "changomas",
    );
    assert.equal(chango?.promos[0]?.kind, "precio_rebajado");
    assert.equal(chango?.promos[0]?.percentOff, 30);
    assert.equal(chango?.promos[0]?.promoPrice, 12235.3);
    assert.equal(chango?.promos[0]?.regularPrice, 17479);
  });

  it("parsea metros del papel higiénico cuando el catálogo no trae unidad", () => {
    const product = mapVtexProduct(
      {
        productId: "1",
        productName: "Papel higiénico hoja simple Higienol Fresh x18 30 mts",
        link: "https://www.carrefour.com.ar/higienol/p",
        items: [
          {
            itemId: "2",
            ean: "7790250016281",
            measurementUnit: "un",
            unitMultiplier: 1,
            sellers: [{ sellerId: "1", commertialOffer: { Price: 10300, ListPrice: 10300, AvailableQuantity: 10, IsAvailable: true } }],
          },
        ],
      },
      "carrefour",
    );
    assert.equal(product?.unit?.unit, "m");
    assert.equal(product?.unit?.amount, 540);
    assert.equal(product?.unit?.pricePerUnit, 19.07);
  });

  it("marca outlier y no lo elige como más barato", () => {
    const offer = (store: string, price: number): SearchResult => ({
      store,
      storeName: store,
      query: "yerba",
      products: [
        {
          store,
          id: "1",
          skuId: "1",
          name: "Yerba Mañanita 1 kg",
          ean: "7790387015317",
          url: "https://example.test/p",
          price,
          listPrice: price,
          currency: "ARS",
          available: true,
          stockReliable: false,
          priceReliable: true,
          promos: [],
          unit: { amount: 1, unit: "kg", pricePerUnit: price, label: "" },
        },
      ],
    });
    const groups = groupOffers([offer("jumbo", 1000), offer("disco", 5000), offer("vea", 5200), offer("dia", 5400)]);
    const jumbo = groups[0]?.offers.find((row) => row.store === "jumbo");
    assert.equal(jumbo?.outlier, true);
    assert.equal(jumbo?.product.price, 1000);
    assert.match(jumbo?.alert || "", /outlier/i);
    assert.match(jumbo?.alert || "", /3 veces|tercio/);
    assert.equal(groups[0]?.cheapest?.store, "disco");
    assert.equal(groups[0]?.priceRange?.minPrice, 5000);
    assert.ok((groups[0]?.alerts.length ?? 0) > 0);
  });

  it("no marca outlier si el mismo EAN quedó en metros distintos", () => {
    const row = (store: string, amount: number, price: number): SearchResult => ({
      store,
      storeName: store,
      query: "papel",
      products: [
        {
          store,
          id: "1",
          skuId: "1",
          name: "Papel 30 m",
          ean: "7790250015536",
          url: "https://example.test/p",
          price,
          listPrice: price,
          currency: "ARS",
          available: true,
          stockReliable: true,
          priceReliable: true,
          promos: [],
          unit: {
            amount,
            unit: "m",
            pricePerUnit: Math.round((price / amount) * 100) / 100,
            label: "",
            ...(amount === 120 ? { rolls: 4, metersPerRoll: 30, pricePerRoll: price / 4 } : {}),
          },
        },
      ],
    });
    const groups = groupOffers([
      row("carrefour", 120, 2649),
      row("dia", 30, 2600),
      row("jumbo", 30, 2700),
      row("vea", 30, 2650),
    ]);
    assert.equal(groups[0]?.comparableUnit, null);
    assert.equal(groups[0]?.offers.some((offer) => offer.outlier), false);
    assert.match(groups[0]?.alerts.join(" ") || "", /contenido declarado/);
    assert.equal(groups[0]?.cheapest?.store, "dia");
  });

  it("un EAN sin stock no gana el compare", () => {
    const coto = mapCotoHit(
      {
        value: "Leche Entera Clasica LA SERENISIMA Larga Vida 1l",
        data: {
          id: "prod00509752",
          product_main_ean: "7790742357007",
          product_list_price: 282.98,
          store_availability: [],
          price: [{ store: "200", listPrice: 282.98, priceWithoutTax: null }],
        },
      },
      "200",
    );
    assert.ok(coto);
    const jumbo: Product = {
      store: "jumbo",
      id: "1",
      skuId: "1",
      name: "Leche 1 l",
      ean: "7790742357007",
      url: "https://example.test/j",
      price: 3031,
      listPrice: 3031,
      currency: "ARS",
      available: true,
      stockReliable: false,
      priceReliable: true,
      promos: [],
    };
    const groups = groupOffers([
      { store: "coto", storeName: "Coto", query: "leche", products: [coto] },
      { store: "jumbo", storeName: "Jumbo", query: "leche", products: [jumbo] },
    ]);
    assert.equal(groups[0]?.cheapest?.store, "jumbo");
    assert.equal(groups[0]?.offers.find((row) => row.store === "coto")?.alert, "Sin stock");
  });

  it("completa por EAN a la cadena que no lo tenía en el top", async () => {
    const playadito = (store: string, available: boolean): Product => ({
      store,
      id: "p",
      skuId: "p",
      name: "Yerba Mate Suave PLAYADITO 500 Gr",
      ean: "7790387012309",
      url: `https://example.test/${store}`,
      price: 2800,
      listPrice: 2800,
      currency: "ARS",
      available,
      stockReliable: true,
      stock: available ? 4 : 0,
      promos: [],
      unit: { amount: 0.5, unit: "kg", pricePerUnit: 5600, label: "" },
    });
    const other: Product = {
      store: "carrefour",
      id: "otro",
      skuId: "otro",
      name: "Otra yerba 500 gr",
      ean: "7790000000999",
      url: "https://example.test/otra",
      price: 3000,
      listPrice: 3000,
      currency: "ARS",
      available: true,
      stockReliable: true,
      promos: [],
    };
    const adapter = (id: string, products: Product[], byEan: Product | null): StoreAdapter => ({
      id,
      name: id,
      homepage: "https://example.test",
      loginRequiredToBuildCart: false,
      loginRequiredToPay: true,
      limitations: "",
      search: async () => ({ store: id, storeName: id, query: "playadito", products }),
      getProduct: async (ean) => (ean === "7790387012309" ? byEan : null),
      listLocations: async () => [],
    });
    const report = await compareSearch(
      [
        adapter("jumbo", [playadito("jumbo", true)], playadito("jumbo", true)),
        adapter("carrefour", [other], { ...playadito("carrefour", false), alerts: ["Sin stock"] }),
      ],
      "playadito",
      { limit: 1 },
    );
    const group = report.sameProduct.find((row) => row.ean === "7790387012309");
    assert.ok(group);
    assert.equal(group?.offers.length, 2);
    const carrefour = group?.offers.find((row) => row.store === "carrefour");
    assert.equal(carrefour?.product.available, false);
    assert.match(carrefour?.product.alerts?.join(" ") || "", /Sin stock/);
    assert.match(carrefour?.product.alerts?.join(" ") || "", /EAN/);
    assert.equal(group?.cheapest?.store, "jumbo");
  });
});
