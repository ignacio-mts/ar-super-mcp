import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PoliteClient, withHttpClient } from "../core/http.js";
import type { Product, SearchResult } from "../core/types.js";
import { groupByEan } from "../stores/compare.js";
import { mapCotoHit } from "../stores/coto.js";
import { clearVtexSegmentCache, createVtexStore, mapVtexProduct } from "../stores/vtex.js";

function offer(store: string, ean: string, price: number | null, name = "Leche 1 l"): Product {
  return {
    store,
    id: `${store}-${ean}`,
    skuId: "1",
    name,
    ean,
    url: "https://example.test/p",
    price,
    listPrice: price,
    currency: "ARS",
    available: true,
    stockReliable: true,
    promos: [],
    ...(price != null
      ? { priceSource: { source: "commercialOffer" as const, sellingPrice: price, offerPrice: price, listPrice: price } }
      : {}),
  };
}

function search(store: string, products: Product[]): SearchResult {
  return { store, storeName: store, query: "leche", products };
}

describe("mapeo fiel", () => {
  it("publica el lowPrice de priceRange y deja el ListPrice del offer en crudo", () => {
    const product = mapVtexProduct(
      {
        productId: "394453",
        productName: "Leche Uat La Serenisima 1 - 1 Lt",
        brand: "LA SERENISIMA",
        link: "/leche-uat/p",
        priceRange: {
          sellingPrice: { lowPrice: 2590, highPrice: 2590 },
          listPrice: { lowPrice: 2590, highPrice: 2590 },
        },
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
                commertialOffer: { Price: 1800, ListPrice: 180000, AvailableQuantity: 99999, IsAvailable: true },
              },
            ],
          },
        ],
      },
      "jumbo",
    );
    assert.equal(product?.price, 2590);
    assert.equal(product?.listPrice, 2590);
    assert.equal(product?.priceSource?.source, "priceRange");
    assert.equal(product?.priceSource?.offerPrice, 1800);
    assert.equal(product?.priceSource?.offerListPrice, 180000);
    assert.equal(product?.ean, "7790742363107");
    assert.equal(product?.sizeFromName?.amount, 1);
    assert.equal(product?.sizeFromName?.unit, "l");
    assert.equal(product?.sizeFromName?.source, "name");
    assert.equal(product?.derivedUnitPrice?.pricePerUnit, 2590);
    assert.equal(product?.derivedUnitPrice?.source, "derived");
    assert.equal(product?.stock, 99999);
    assert.equal(product?.stockReliable, false);
    assert.equal(product?.sellerName, "Jumbo Argentina IO");
  });

  it("sin priceRange copia Price y ListPrice sin pasar centavos a pesos", () => {
    const product = mapVtexProduct(
      {
        productId: "1",
        productName: "Leche 1 l",
        items: [
          {
            itemId: "2",
            measurementUnit: "un",
            unitMultiplier: 1,
            sellers: [
              { sellerId: "1", commertialOffer: { Price: 3031, ListPrice: 303100, AvailableQuantity: 4, IsAvailable: true } },
            ],
          },
        ],
      },
      "jumbo",
    );
    assert.equal(product?.price, 3031);
    assert.equal(product?.listPrice, 303100);
    assert.equal(product?.priceSource?.source, "commercialOffer");
    assert.equal(product?.stock, 4);
    assert.equal(product?.stockReliable, true);
  });

  it("guarda el gramaje y PrecioPorUnd del sitio y no los usa como tamaño", () => {
    const product = mapVtexProduct(
      {
        productId: "9",
        productName: "Atun al natural 80 g 3 u",
        "Gramaje factor de conversión": ["0,24"],
        PrecioPorUnd: ["20829"],
        UnidaddeMedida: ["KG"],
        items: [
          {
            itemId: "9",
            ean: "779",
            measurementUnit: "un",
            unitMultiplier: 1,
            sellers: [{ sellerId: "1", commertialOffer: { Price: 5000, ListPrice: 5000, AvailableQuantity: 3, IsAvailable: true } }],
          },
        ],
      },
      "changomas",
    );
    assert.equal(product?.sizeFromName?.amount, 0.08);
    assert.equal(product?.sizeFromName?.unit, "kg");
    assert.equal(product?.sizeFromName?.count, 3);
    assert.equal(product?.raw?.gramaje?.["Gramaje factor de conversión"], "0,24");
    assert.equal(product?.raw?.precioPorUnd, "20829");
    assert.equal(product?.raw?.measurementUnit, "un");
    assert.equal(product?.unitPrice?.source, "site");
    assert.equal(product?.unitPrice?.amount, 20829);
    assert.equal(product?.unitPrice?.unit, "KG");
    assert.equal(product?.derivedUnitPrice?.pricePerUnit, 62500);
  });

  it("mapea Coto con el precio de la sucursal pedida y el formato crudo", () => {
    const product = mapCotoHit(
      {
        value: "Azúcar La Campechana 1kg",
        data: {
          id: "prod00614276",
          sku_id: "sku00614276",
          product_brand: "La Campechana",
          product_main_ean: "779",
          product_format: "1 kg",
          product_format_quantity: 1,
          product_list_price: 1500,
          price: [
            { store: "092", listPrice: 1390, formatPrice: 1390 },
            { store: "200", listPrice: 1450, formatPrice: 1450 },
          ],
          store_availability: ["200", "092"],
          image_url: "https://example.test/azucar.jpg",
        },
      },
      "200",
    );
    assert.equal(product?.price, 1450);
    assert.equal(product?.listPrice, 1500);
    assert.equal(product?.priceSource?.source, "constructor");
    assert.equal(product?.raw?.productFormat, "1 kg");
    assert.equal(product?.raw?.formatPrice, 1450);
    assert.equal(product?.sizeFromName?.amount, 1);
    assert.equal(product?.sizeFromName?.unit, "kg");
    assert.equal(product?.available, true);
    assert.equal(product?.pricingStoreId, "200");
    assert.equal(product?.imageUrl, "https://example.test/azucar.jpg");
  });

  it("si la sucursal no está en el payload, no inventa el precio de otra", () => {
    const product = mapCotoHit(
      {
        value: "Azúcar 1kg",
        data: {
          id: "prod1",
          price: [{ store: "092", listPrice: 1390 }],
          store_availability: ["092"],
        },
      },
      "200",
    );
    assert.equal(product?.price, null);
    assert.equal(product?.available, false);
    assert.equal(product?.stock, 0);
  });
});

describe("compare por EAN exacto", () => {
  it("junta el mismo EAN y el rango es el mínimo y máximo de góndola", () => {
    const groups = groupByEan([
      search("jumbo", [offer("jumbo", "779", 3031), offer("jumbo", "111", 500, "Otra cosa")]),
      search("dia", [offer("dia", "779", 2800), offer("dia", "222", 100, "Sin grupo")]),
    ]);
    assert.deepEqual(
      groups.map((group) => group.ean),
      ["111", "222", "779"],
    );
    const leche = groups.find((group) => group.ean === "779");
    assert.equal(leche?.offers.length, 2);
    assert.deepEqual(leche?.priceRange, { minPrice: 2800, maxPrice: 3031 });
  });

  it("no junta EAN distintos ni ofertas sin código", () => {
    const loose = offer("coto", "", 900, "Yerba");
    loose.ean = undefined;
    const groups = groupByEan([search("coto", [loose, offer("coto", "779", 1000)]), search("vea", [offer("vea", "0779", 1100)])]);
    assert.equal(groups.length, 2);
    assert.equal(groups.find((group) => group.ean === "779")?.offers.length, 1);
    assert.equal(groups.find((group) => group.ean === "0779")?.offers.length, 1);
  });
});

describe("errores del sitio", () => {
  it("un 500 no vuelve como búsqueda vacía", async () => {
    const fetchImpl: typeof fetch = async () => new Response("no", { status: 500 });
    const client = new PoliteClient({ fetchImpl, minIntervalMs: 0, cacheTtlMs: 0, timeoutMs: 1000 });
    clearVtexSegmentCache();
    const store = createVtexStore({
      id: "dia",
      name: "Día",
      baseUrl: "https://diaonline.supermercadosdia.com.ar",
      limitations: "",
    });
    await assert.rejects(() => withHttpClient(client, () => store.search("leche", { postalCode: "1425", limit: 2 })));
  });

  it("respeta el límite en la URL y no dispara otra búsqueda", async () => {
    const urls: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      urls.push(url);
      if (url.includes("/api/sessions")) {
        return new Response(JSON.stringify({ segmentToken: "" }), { status: 201, headers: { "content-type": "application/json" } });
      }
      if (url.includes("intelligent-search")) {
        return new Response(
          JSON.stringify({
            products: [
              {
                productId: "1",
                productName: "Leche 1 l",
                items: [
                  {
                    itemId: "2",
                    ean: "779",
                    sellers: [{ sellerId: "1", commertialOffer: { Price: 1000, ListPrice: 1000, AvailableQuantity: 2, IsAvailable: true } }],
                  },
                ],
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      throw new Error(`pedido de más: ${url}`);
    };
    const client = new PoliteClient({ fetchImpl, minIntervalMs: 0, cacheTtlMs: 0, timeoutMs: 1000 });
    clearVtexSegmentCache();
    const store = createVtexStore({ id: "carrefour", name: "Carrefour", baseUrl: "https://www.carrefour.com.ar", limitations: "" });
    const result = await withHttpClient(client, () => store.search("leche", { postalCode: "1425", limit: 3 }));
    assert.equal(result.products.length, 1);
    assert.equal(result.products[0]?.price, 1000);
    const searchUrl = urls.find((url) => url.includes("intelligent-search"));
    assert.match(searchUrl || "", /count=3/);
    assert.match(searchUrl || "", /query=leche/);
    assert.equal(urls.filter((url) => url.includes("catalog_system") || url.includes("ac.cnstrc.com")).length, 0);
  });
});
