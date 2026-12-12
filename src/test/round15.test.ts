import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { applyQueryRelevance, markUnitPriceOutliers } from "../core/fallback.js";
import { checkCompare, checkSearch } from "../invariants/check.js";
import { parsePackSize, round2 } from "../core/money.js";
import type { Product, SearchResult } from "../core/types.js";
import { groupOffers } from "../stores/compare.js";
import { mapCotoHit } from "../stores/coto.js";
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
          ean: "7790000000150",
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
        id: "prod15",
        sku_id: "sku15",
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

describe("ronda 15", () => {
  it("X3 separado de un peso no multiplica; 6 x 210 g y el volumen de latas sí", () => {
    const name = "Galletitas Crackers Pack Familiar X3 Traviata 324g";
    assert.equal(parsePackSize(name)?.amount, 0.324);
    assert.equal(parsePackSize(name)?.unit, "kg");
    assert.equal(parsePackSize("6 x 210 g")?.amount, 1.26);
    assert.equal(parsePackSize("Obleas Opera clásicas x4 220 grs")?.amount, 0.22);
    assert.equal(parsePackSize("Cerveza Quilmes Clásica Lata 473mlx6")?.amount, 2.838);

    const pack = coto(name, 2664);
    assert.equal(pack?.unit?.amount, 0.324);
    assert.equal(pack?.unit?.pricePerUnit, round2(2664 / 0.324));
    assert.match(pack?.alerts?.join(" ") || "", /paquete|pack/i);

    const corroborated = vtex(name, 2664, {
      "Gramaje factor de conversión": ["0.972"],
      "Gramaje de unidad de medida": ["KG"],
    });
    assert.equal(corroborated?.unit?.amount, 0.972);
    assert.match(corroborated?.unit?.specSource || "", /gramaje/i);
  });

  it("el consenso de EAN corre antes del descarte de menos de 5 g", () => {
    const name = "Queso En Hebras Cuatro Quesos La Paulina Bol 1 Grm";
    const alone = coto(name, 2949, { product_main_ean: "7790398100080" });
    assert.equal(alone?.unit, undefined);
    const flagged = checkSearch({ store: "coto", storeName: "Coto", query: "queso", products: [alone!] });
    assert.equal(flagged.some((item) => item.code === "tiny-food-size"), false);

    const ean = "7790398100080";
    const peer = (store: string): SearchResult =>
      result(store, "queso", [
        priced({
          store,
          name: "Queso En Hebras La Paulina 80 g",
          ean,
          price: 2949,
          categories: ["/Frescos/Quesos/"],
          unit: { amount: 0.08, unit: "kg", pricePerUnit: round2(2949 / 0.08), label: "", specSource: `${store}:nombre` },
        }),
      ]);
    const groups = groupOffers([
      result("coto", "queso", [alone!]),
      peer("changomas"),
      peer("carrefour"),
      peer("dia"),
    ]);
    const offer = groups.find((group) => group.ean === ean)?.offers.find((item) => item.store === "coto");
    assert.equal(offer?.product.unit?.amount, 0.08);
    assert.match(offer?.product.unit?.specSource || "", /consenso/i);
    assert.equal(groups.find((group) => group.ean === ean)?.comparableUnit, "kg");
  });

  it("el azúcar común no se juzga contra light, mascabo u orgánica, y el $/un no marca outlier", () => {
    const sugar = (name: string, per: number): Product =>
      priced({
        name,
        price: per,
        categories: ["/Almacén/Azúcar y Edulcorantes/Azúcar/"],
        unit: { amount: 1, unit: "kg", pricePerUnit: per, label: "" },
      });
    const sugars = markUnitPriceOutliers(
      [
        sugar("Azúcar común Bulnez 1 kg", 1390),
        sugar("Azúcar Ledesma 1 kg", 1634),
        sugar("Azúcar común Plus 1 kg", 1500),
        sugar("Azúcar light 1 kg", 4500),
        sugar("Azúcar mascabo 1 kg", 5200),
        sugar("Azúcar Orgánica Terrasana 1 kg", 11780),
        sugar("Azúcar orgánica 1 kg", 11200),
        sugar("Azúcar orgánica integral 1 kg", 12000),
      ],
      "azucar",
    );
    assert.equal(sugars.find((item) => /bulnez/i.test(item.name))?.outlier, undefined);
    assert.equal(sugars.find((item) => /terrasana/i.test(item.name))?.outlier, undefined);
    assert.equal(sugars.find((item) => /light/i.test(item.name))?.outlier, undefined);

    const tea = (name: string, per: number): Product =>
      priced({
        name,
        price: round2(per * 25),
        categories: ["/Almacén/Infusiones/Té/"],
        unit: { amount: 25, unit: "un", pricePerUnit: per, label: "" },
      });
    const teas = markUnitPriceOutliers(
      [
        tea("Té Negro Día 25 Ud.", 30),
        tea("Té Negro Saint Gottard 25 Ud.", 177.5),
        tea("Té Negro Taragui 25 Ud.", 180),
        tea("Té Negro La Virginia 25 Ud.", 170),
      ],
      "te",
    );
    assert.equal(teas.find((item) => /día|dia/i.test(item.name))?.outlier, undefined);
  });

  it("tres cadenas de acuerdo no dejan outlier ni en la búsqueda ni en el compare", () => {
    const ean = "7790000000170";
    const swift = (store: string, outlier = false): SearchResult =>
      result(store, "atun", [
        priced({
          store,
          name: "Atún Swift en aceite 170 Gr.",
          ean,
          price: 4600,
          categories: ["/Almacén/Conservas/Atún/"],
          outlier,
          alerts: outlier ? ["Outlier: el precio por kg (27058.82) se aleja de la mediana de su tipo (8000)."] : [],
          unit: { amount: 0.17, unit: "kg", pricePerUnit: round2(4600 / 0.17), label: "" },
        }),
        priced({
          store,
          name: "Atún Aliada al natural 170 g",
          ean: `77900000018${store.length}`,
          price: 1599,
          categories: ["/Almacén/Conservas/Atún/"],
          unit: { amount: 0.17, unit: "kg", pricePerUnit: round2(1599 / 0.17), label: "" },
        }),
      ]);
    const groups = groupOffers([swift("dia", true), swift("carrefour", true), swift("changomas", true)]);
    const offers = groups.find((group) => group.ean === ean)?.offers || [];
    assert.equal(offers.length, 3);
    assert.ok(offers.every((offer) => offer.outlier !== true));
    assert.ok(offers.every((offer) => offer.product.outlier !== true));
  });

  it("galletas de arroz matchea tostadas y el EAN unifica la relación", () => {
    const toast = (store: string, categories: string[]): Product =>
      priced({
        store,
        name: "Tostadas de Arroz Riera 150 g",
        ean: "7790000000155",
        price: 1800,
        categories,
        unit: { amount: 0.15, unit: "kg", pricePerUnit: round2(1800 / 0.15), label: "" },
      });
    const ranked = applyQueryRelevance("galletas de arroz", [
      toast("coto", ["/Almacén/Galletitas/Galletas de arroz/"]),
      toast("vea", ["/Almacén/Panificados/Tostadas/"]),
      priced({
        store: "vea",
        name: "Sidra 1888 720 ml",
        price: 2500,
        categories: ["/Bebidas/Sidras/"],
        unit: { amount: 0.72, unit: "l", pricePerUnit: round2(2500 / 0.72), label: "" },
      }),
    ]);
    assert.equal(ranked.find((item) => /tostadas/i.test(item.name) && item.store === "vea")?.unrelated, undefined);
    assert.equal(ranked.find((item) => /sidra/i.test(item.name))?.unrelated, true);

    const rice = applyQueryRelevance("arroz integral", [
      priced({
        name: "Tostadas de arroz integrales 150 g",
        price: 1100,
        categories: ["/Almacén/Galletitas/Galletas de arroz/"],
      }),
      priced({
        name: "Arroz integral Gallo 1 kg",
        price: 2200,
        categories: ["/Almacén/Arroz/Integral/"],
      }),
    ]);
    assert.equal(rice.find((item) => /tostadas/i.test(item.name))?.unrelated, true);

    const vea = toast("vea", ["/Almacén/Arroz/Tostadas/"]);
    vea.unrelated = true;
    vea.alerts = ["No está relacionado con la búsqueda. Queda al final y no entra en el rango de precios."];
    const groups = groupOffers([
      result("coto", "galletas de arroz", [toast("coto", ["/Almacén/Galletitas/Galletas de arroz/"])]),
      result("carrefour", "galletas de arroz", [toast("carrefour", ["/Almacén/Galletitas/"])]),
      result("vea", "galletas de arroz", [vea]),
      result("jumbo", "galletas de arroz", [{ ...toast("jumbo", ["/Almacén/Arroz/"]), unrelated: true }]),
      result("disco", "galletas de arroz", [{ ...toast("disco", ["/Almacén/Arroz/"]), unrelated: true }]),
    ]);
    const offers = groups.find((group) => group.ean === "7790000000155")?.offers || [];
    assert.ok(offers.every((offer) => offer.product.unrelated !== true));
  });

  it("473 CC 6 Unidades es el six-pack y el consenso no lo pisa con la lata suelta", () => {
    const name = "Cerveza Stella Artois Pack Latas 473 CC 6 Unidades";
    assert.equal(parsePackSize(name)?.unit, "l");
    assert.ok(Math.abs((parsePackSize(name)?.amount || 0) - 2.838) < 1e-6);

    const pack = coto(name, 25728, { product_main_ean: "7790000000473" });
    assert.equal(pack?.unit?.unit, "l");
    assert.ok(Math.abs((pack?.unit?.amount || 0) - 2.838) < 1e-6);
    assert.equal(pack?.unit?.pricePerUnit, round2(25728 / 2.838));

    const ean = "7790000000473";
    const single = (store: string): SearchResult =>
      result(store, "cerveza", [
        priced({
          store,
          name: "Cerveza Stella Artois Lata 473 CC",
          ean,
          price: 2705,
          unit: { amount: 0.473, unit: "l", pricePerUnit: round2(2705 / 0.473), label: "", specSource: `${store}:nombre` },
        }),
      ]);
    const groups = groupOffers([
      result("coto", "cerveza", [pack!]),
      single("dia"),
      single("jumbo"),
      single("vea"),
    ]);
    const cotoOffer = groups.find((group) => group.ean === ean)?.offers.find((offer) => offer.store === "coto");
    assert.ok(Math.abs((cotoOffer?.product.unit?.amount || 0) - 2.838) < 1e-6);
    const codes = checkCompare("cerveza", groups, groups[0]?.priceRange ?? null).map((item) => item.code);
    assert.equal(codes.includes("ean-size-diverges"), false);
  });

  it("500 ml de aceite queda en litros y no verificado contra una ficha en kilos", () => {
    const name = "Aceite de Oliva Virgen Botella Pet Dia 500 Ml.";
    const bySheet = vtex(name, 6450, {
      properties: [
        { name: "PrecioPorUnd", values: ["12900.00"] },
        { name: "UnidaddeMedida", values: ["1 Kg"] },
      ],
      categories: ["/Almacén/Aceites/Aceite de oliva/"],
    });
    assert.equal(bySheet?.unit?.unit, "l");
    assert.equal(bySheet?.unit?.amount, 0.5);
    assert.equal(bySheet?.unit?.pricePerUnit, round2(6450 / 0.5));
    assert.notEqual(bySheet?.unit?.confidence, "verified");
    assert.notEqual(bySheet?.specs?.liters?.confidence, "verified");

    const byGramaje = vtex(name, 6450, {
      properties: [{ name: "PrecioPorUnd", values: ["12900.00"] }],
      "Gramaje factor de conversión": ["0.5"],
      "Gramaje de unidad de medida": ["KG"],
      categories: ["/Almacén/Aceites/Aceite de oliva/"],
    });
    assert.equal(byGramaje?.unit?.unit, "l");
    assert.equal(byGramaje?.unit?.amount, 0.5);
    assert.notEqual(byGramaje?.unit?.confidence, "verified");

    const codes = checkSearch({
      store: "dia",
      storeName: "Día",
      query: "aceite",
      products: [
        priced({
          name,
          price: 6450,
          categories: ["/Almacén/Aceites/"],
          unit: { amount: 0.5, unit: "kg", pricePerUnit: 12900, label: "", confidence: "verified", specSource: "vtex:PrecioPorUnd" },
        }),
      ],
    }).map((item) => item.code);
    assert.ok(codes.includes("volume-published-as-kg"));
  });
});
