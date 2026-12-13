import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decideCoverage, loadCoverageFile, usableShelf } from "../core/coverage.js";
import { cotoFallbackWarning, cotoMissingStoreWarning, cotoPostalNote } from "../core/coto-location.js";
import { PoliteClient, withHttpClient } from "../core/http.js";
import { createCotoStore } from "../stores/coto.js";
import { clearVtexSegmentCache, createVtexStore } from "../stores/vtex.js";

const gaps = [
  {
    chain: "changomas",
    postalCode: "1722",
    fallbackPostalCodes: ["1718", "1714"],
    reason: "sin almacén",
  },
];

describe("cobertura por código postal", () => {
  it("la tabla verificada incluye Merlo para ChangoMás y Carrefour", () => {
    const file = loadCoverageFile();
    assert.equal(file.checkedOn, "2026-12-13");
    const changomas = file.gaps.find((gap) => gap.chain === "changomas" && gap.postalCode === "1722");
    const carrefour = file.gaps.find((gap) => gap.chain === "carrefour" && gap.postalCode === "1722");
    assert.deepEqual(changomas?.fallbackPostalCodes, ["1718", "1714"]);
    assert.deepEqual(carrefour?.fallbackPostalCodes, ["1718", "1714"]);
  });

  it("reintenta un hueco aunque haya precios de otro rubro", () => {
    const decision = decideCoverage({
      chain: "changomas",
      postalCode: "1722",
      usable: true,
      tableEnabled: true,
      gaps,
    });
    assert.deepEqual(decision?.fallbacks, ["1718", "1714"]);
  });

  it("no pisa un CP que sí tiene góndola", () => {
    assert.equal(
      decideCoverage({ chain: "dia", postalCode: "1425", usable: true, tableEnabled: true, gaps }),
      null,
    );
  });

  it("una lista vacía no reintenta", () => {
    assert.equal(
      decideCoverage({
        chain: "changomas",
        postalCode: "1722",
        usable: true,
        override: [],
        tableEnabled: true,
        gaps,
      }),
      null,
    );
  });

  it("el respaldo del caller reemplaza la tabla y no pisa un resultado útil fuera de la tabla", () => {
    const outside = decideCoverage({
      chain: "dia",
      postalCode: "1425",
      usable: true,
      override: ["1714"],
      tableEnabled: true,
      gaps,
    });
    const inside = decideCoverage({
      chain: "changomas",
      postalCode: "1722",
      usable: true,
      override: ["1714"],
      tableEnabled: true,
      gaps,
    });
    assert.equal(outside, null);
    assert.deepEqual(inside?.fallbacks, ["1714"]);
  });
});

function vtexProduct(name: string, price: number, available: boolean) {
  return {
    productId: name,
    productName: name,
    items: [
      {
        itemId: "9",
        ean: "779",
        sellers: [
          {
            sellerId: "1",
            commertialOffer: {
              Price: available ? price : 0,
              ListPrice: price,
              AvailableQuantity: available ? 4 : 0,
              IsAvailable: available,
            },
          },
        ],
        ...(available ? {} : {}),
      },
    ],
    ...(available
      ? {}
      : {
          priceRange: { sellingPrice: { lowPrice: price, highPrice: price } },
        }),
  };
}

describe("búsqueda con respaldo de CP", () => {
  it("en ChangoMás 1722 publica el CP de respaldo y no el lavarropas", async () => {
    const urls: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      urls.push(url);
      const headers = (init?.headers || {}) as Record<string, string>;
      if (url.includes("/api/sessions")) {
        const body = JSON.parse(String(init?.body || "{}")) as { public?: { postalCode?: { value?: string } } };
        const postal = body.public?.postalCode?.value || "";
        return new Response(JSON.stringify({ segmentToken: postal }), {
          status: 201,
          headers: { "content-type": "application/json" },
        });
      }
      const postal = headers.Cookie?.split("=")[1] || "";
      const product =
        postal === "1718" ? vtexProduct("Arroz largo fino 1 kg", 1800, true) : vtexProduct("Lavarropas 6.5 kg", 400000, true);
      return new Response(JSON.stringify({ products: [product] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const client = new PoliteClient({ fetchImpl, minIntervalMs: 0, cacheTtlMs: 0, timeoutMs: 1000 });
    clearVtexSegmentCache();
    const store = createVtexStore({
      id: "changomas",
      name: "ChangoMás",
      baseUrl: "https://www.masonline.com.ar",
      limitations: "",
    });
    const result = await withHttpClient(client, () => store.search("arroz", { postalCode: "1722", limit: 3 }));
    assert.equal(result.postalCode, "1718");
    assert.equal(result.postalCodeRequested, "1722");
    assert.equal(result.coverage?.usedPostalCode, "1718");
    assert.equal(result.products[0]?.name, "Arroz largo fino 1 kg");
    assert.match(result.locationWarning || "", /1718/);
    assert.equal(urls.filter((url) => url.includes("intelligent-search")).length, 2);
  });

  it("avisa y no cambia el CP si el caller manda una lista vacía", async () => {
    let searches = 0;
    const fetchImpl: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/sessions")) {
        return new Response(JSON.stringify({ segmentToken: "1722" }), {
          status: 201,
          headers: { "content-type": "application/json" },
        });
      }
      searches += 1;
      return new Response(JSON.stringify({ products: [vtexProduct("Lavarropas 6.5 kg", 400000, true)] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const client = new PoliteClient({ fetchImpl, minIntervalMs: 0, cacheTtlMs: 0, timeoutMs: 1000 });
    clearVtexSegmentCache();
    const store = createVtexStore({
      id: "changomas",
      name: "ChangoMás",
      baseUrl: "https://www.masonline.com.ar",
      limitations: "",
    });
    const result = await withHttpClient(client, () =>
      store.search("arroz", { postalCode: "1722", limit: 3, fallbackPostalCodes: [] }),
    );
    assert.equal(searches, 1);
    assert.equal(result.postalCode, "1722");
    assert.equal(result.coverage, undefined);
    assert.match(result.locationWarning || "", /No se cambió el CP 1722/);
    assert.equal(result.products[0]?.name, "Lavarropas 6.5 kg");
  });

  it("un CP fuera de la tabla sin stock avisa y no inventa otro", async () => {
    const fetchImpl: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/sessions")) {
        return new Response(JSON.stringify({ segmentToken: "x" }), {
          status: 201,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ products: [vtexProduct("Arroz 1 kg", 1800, false)] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const client = new PoliteClient({ fetchImpl, minIntervalMs: 0, cacheTtlMs: 0, timeoutMs: 1000 });
    clearVtexSegmentCache();
    const store = createVtexStore({ id: "dia", name: "Día", baseUrl: "https://dia.example", limitations: "" });
    const result = await withHttpClient(client, () => store.search("arroz", { postalCode: "1425", limit: 2 }));
    assert.equal(usableShelf(result.products), false);
    assert.match(result.locationWarning || "", /1425/);
    assert.equal(result.coverage, undefined);
  });
});

describe("sucursal de Coto", () => {
  it("208 es Merlo y no está en el catálogo online", () => {
    assert.match(cotoMissingStoreWarning("208"), /MERLO/);
    assert.match(cotoMissingStoreWarning("208"), /no tiene fila de precio/);
    assert.match(cotoPostalNote("1722", "200") || "", /208/);
    assert.match(cotoPostalNote("1722", "200") || "", /sucursal 200/);
    assert.equal(cotoPostalNote("1425", "200"), undefined);
  });

  it("no reemplaza 208 salvo que se pida un respaldo", async () => {
    const fetchImpl: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          response: {
            results: [
              {
                value: "Arroz Largo Fino 1kg",
                data: {
                  id: "prod1",
                  sku_id: "sku1",
                  product_brand: "Lucchetti",
                  price: [{ store: "200", listPrice: 1800 }],
                  store_availability: ["200"],
                },
              },
            ],
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    const client = new PoliteClient({ fetchImpl, minIntervalMs: 0, cacheTtlMs: 0, timeoutMs: 1000 });
    const store = createCotoStore();
    const missing = await withHttpClient(client, () => store.search("arroz", { storeId: "208", postalCode: "1722" }));
    assert.equal(missing.products[0]?.price, null);
    assert.equal(missing.pricingStoreId, "208");
    assert.match(missing.locationWarning || "", /208/);
    assert.equal(missing.coverage, undefined);

    const replaced = await withHttpClient(client, () =>
      store.search("arroz", { storeId: "208", postalCode: "1722", fallbackStoreIds: ["200"] }),
    );
    assert.equal(replaced.products[0]?.price, 1800);
    assert.equal(replaced.pricingStoreId, "200");
    assert.equal(replaced.coverage?.requestedStoreId, "208");
    assert.equal(replaced.coverage?.usedStoreId, "200");
    assert.match(cotoFallbackWarning("208", "200"), /200/);
  });
});
