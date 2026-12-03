import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bestEffectivePrice, promoFromVtexTeaser, promosFromCoto, promosFromVtexProduct } from "../core/promos.js";

describe("promos", () => {
  it("lee el teaser de VTEX con campos de .NET", () => {
    const promo = promoFromVtexTeaser({
      "<Name>k__BackingField": "Tarjeta Carrefour 15%",
      "<Conditions>k__BackingField": {
        "<MinimumQuantity>k__BackingField": 0,
        "<Parameters>k__BackingField": [{ "<Name>k__BackingField": "RestrictionsBins", "<Value>k__BackingField": "507858" }],
      },
      "<Effects>k__BackingField": {
        "<Parameters>k__BackingField": [{ "<Name>k__BackingField": "PercentualDiscount", "<Value>k__BackingField": "15" }],
      },
    });
    assert.ok(promo);
    assert.equal(promo?.kind, "payment");
    assert.equal(promo?.percentOff, 15);
    assert.match(promo?.description || "", /no en el precio de góndola/);
  });

  it("lee un 2x1 de Coto", () => {
    const promos = promosFromCoto({
      discounts: [
        {
          comments: "No acumulable con otras promos",
          takingText: "Llevando 2",
          discountText: "2x1",
          discountPrice: "$6500.00",
          regularPriceText: "Precio Contado: $13000",
        },
      ],
      discounts_payment_methods: [
        {
          precioCuota: "$6500",
          cantidadCuotas: "1",
          imagenDescuento: "/content/images/cdigi/ofertas/pagando-con-todas-tarjetas.png",
        },
      ],
    });
    assert.equal(promos[0]?.label, "Llevando 2 · 2x1");
    assert.equal(promos[0]?.kind, "quantity");
    assert.equal(promos[0]?.promoPrice, 6500);
    assert.equal(promos[0]?.regularPrice, 13000);
    assert.equal(promos[1]?.kind, "payment");
    assert.equal(promos[1]?.affectsPrice, false);
    assert.match(promos[1]?.label || "", /tarjetas/);
  });

  it("calcula el 10% de Coto desde la etiqueta cuando el discountPrice no cierra", () => {
    const promos = promosFromCoto(
      {
        discounts: [
          {
            takingText: "Llevando 2",
            discountText: "10%Dto",
            discountPrice: "$1899.04",
            regularPriceText: "Precio Contado: $2225",
          },
        ],
      },
      2225,
    );
    assert.equal(promos[0]?.promoPrice, 2002.5);
    assert.equal(promos[0]?.percentOff, 10);
    assert.equal(promos[0]?.regularPrice, 2225);
    assert.equal(promos[0]?.affectsPrice, true);
    assert.equal(bestEffectivePrice(2225, promos), 2002.5);
  });

  it("no suma 2x1 y 2da al 70% del mismo SKU", () => {
    const offer = {
      Price: 2649,
      ListPrice: 2649,
      Teasers: [
        {
          "<Name>k__BackingField": "Tarjeta Carrefour 15%",
          "<Conditions>k__BackingField": {
            "<MinimumQuantity>k__BackingField": 0,
            "<Parameters>k__BackingField": [{ "<Name>k__BackingField": "RestrictionsBins", "<Value>k__BackingField": "507858" }],
          },
          "<Effects>k__BackingField": {
            "<Parameters>k__BackingField": [{ "<Name>k__BackingField": "PercentualDiscount", "<Value>k__BackingField": "15" }],
          },
        },
        {
          "<Name>k__BackingField": "PROMO-2do al 70% Max 8 unidades Combinable HIGIENOL-Reg-2-70",
          "<Conditions>k__BackingField": { "<MinimumQuantity>k__BackingField": 2, "<Parameters>k__BackingField": [] },
          "<Effects>k__BackingField": { "<Parameters>k__BackingField": [] },
        },
        {
          "<Name>k__BackingField": "PROMO-2x1 Iguales-Reg-2-100-Of Int",
          "<Conditions>k__BackingField": { "<MinimumQuantity>k__BackingField": 2, "<Parameters>k__BackingField": [] },
          "<Effects>k__BackingField": { "<Parameters>k__BackingField": [] },
        },
      ],
      PromotionTeasers: [
        { name: "PROMO-2x1 Iguales-Reg-2-100-Of Int", conditions: { MinimumQuantity: 2 }, effects: { Parameters: [] } },
      ],
    };
    const promos = promosFromVtexProduct(offer, {}, 2649);
    const labels = promos.map((promo) => promo.label);
    assert.equal(labels.filter((label) => label === "2x1").length, 1);
    assert.ok(labels.includes("2da al 70%"));
    assert.equal(promos.find((promo) => promo.kind === "payment")?.affectsPrice, false);
    const twoForOne = promos.find((promo) => promo.label === "2x1");
    const second = promos.find((promo) => promo.label === "2da al 70%");
    assert.equal(twoForOne?.effectiveUnitPrice, 1324.5);
    assert.equal(second?.percentOff, 35);
    assert.equal(second?.effectiveUnitPrice, 1721.85);
    assert.match(second?.description || "", /70% de descuento en la 2/);
    assert.equal(bestEffectivePrice(2649, promos), 1324.5);
  });

  it("2do al 50% y 3x2 usan el unitario real", () => {
    const half = promosFromVtexProduct(
      {
        teasers: [
          {
            name: "2do al 50%",
            conditions: { minimumQuantity: 2, parameters: [] },
            effects: { parameters: [] },
          },
        ],
      },
      {},
      2000,
    );
    assert.equal(half[0]?.label, "2da al 50%");
    assert.equal(half[0]?.affectsPrice, true);
    assert.equal(half[0]?.effectiveUnitPrice, 1500);
    assert.equal(bestEffectivePrice(2000, half), 1500);

    const three = promosFromVtexProduct(
      {
        teasers: [
          {
            name: "PROMO-3x2",
            conditions: { minimumQuantity: 3, parameters: [] },
            effects: { parameters: [] },
          },
        ],
      },
      {},
      900,
    );
    assert.equal(three[0]?.label, "3x2");
    assert.equal(three[0]?.minimumQuantity, 3);
    assert.equal(three[0]?.effectiveUnitPrice, 600);
    assert.equal(bestEffectivePrice(900, three), 600);
  });

  it("Llevando 2 a precio fijo baja el precio efectivo", () => {
    const promos = promosFromVtexProduct(
      {
        Price: 2225,
        ListPrice: 2225,
        teasers: [
          {
            name: "Llevando 2 a $1899 c/u ",
            conditions: { minimumQuantity: 2, parameters: [{ name: "SkuIdsList", value: "274565" }] },
            effects: { parameters: [{ name: "MaximumUnitPriceDiscount", value: "189900" }] },
          },
        ],
      },
      {},
      2225,
    );
    assert.equal(promos[0]?.affectsPrice, true);
    assert.equal(promos[0]?.minimumQuantity, 2);
    assert.equal(promos[0]?.promoPrice, 1899);
    assert.equal(promos[0]?.effectiveUnitPrice, 1899);
    assert.equal(bestEffectivePrice(2225, promos), 1899);
  });

  it("marca los teasers genéricos como informativos", () => {
    const promos = promosFromVtexProduct(
      {
        teasers: [{ name: "Hasta 80% off" }, { name: "Cyber Monday" }],
      },
      [{ id: "1", name: "Hasta 2do al 70% en Almacén y Bebidas" }],
      6100,
    );
    assert.ok(promos.length >= 3);
    assert.ok(promos.every((promo) => promo.affectsPrice === false));
    assert.equal(bestEffectivePrice(6100, promos), 6100);
  });
});
