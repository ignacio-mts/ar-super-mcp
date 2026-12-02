import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { groupOffers } from "../stores/compare.js";
import { mapCotoHit } from "../stores/coto.js";
import { mapVtexProduct } from "../stores/vtex.js";
import type { SearchResult } from "../core/types.js";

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
});
