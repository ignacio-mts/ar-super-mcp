import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { repoRoot } from "../harness/paths.js";
import { parsePaymentPromos, quotePaymentPlan, quotePurchases, weekdayIndex, type QuoteLine } from "../core/payment-quotes.js";

const wednesday = new Date("2026-12-16T15:00:00.000Z");
const sunday = new Date("2026-12-13T15:00:00.000Z");

function line(partial: Partial<QuoteLine> & Pick<QuoteLine, "id" | "store" | "name" | "unitPrice">): QuoteLine {
  return { quantity: 1, ...partial };
}

describe("promos de medio de pago que manda quien llama", () => {
  it("el ejemplo está marcado y no es una promo del sitio", () => {
    const file = JSON.parse(readFileSync(join(repoRoot(), "examples/payment-promos.example.json"), "utf8")) as {
      example: boolean;
      promos: unknown;
    };
    assert.equal(file.example, true);
    const rules = parsePaymentPromos(file.promos);
    assert.equal(rules.length, 2);
    assert.equal(rules.every((rule) => rule.example), true);
  });

  it("miércoles y domingo en Argentina", () => {
    assert.equal(weekdayIndex(wednesday), 3);
    assert.equal(weekdayIndex(sunday), 0);
  });

  it("aplica un porcentaje en caja, reparte el descuento y respeta el tope", () => {
    const rules = parsePaymentPromos([
      {
        id: "qr",
        paymentMethod: "mercado_pago_qr",
        kind: "percent",
        amount: 10,
        cap: 250,
        application: "at_register",
        chains: ["carrefour"],
      },
    ]);
    const plan = quotePaymentPlan(
      [
        line({ id: "a", store: "carrefour", name: "Arroz", unitPrice: 1000 }),
        line({ id: "b", store: "carrefour", name: "Aceite", unitPrice: 3000 }),
      ],
      rules,
      wednesday,
    );
    const quote = plan.quotes[0];
    assert.equal(quote.discount, 250);
    assert.equal(quote.atRegisterTotal, 3750);
    assert.equal(quote.refund, 0);
    assert.equal(quote.netTotal, 3750);
    assert.equal(
      quote.lines.reduce((sum, item) => sum + item.allocatedDiscount, 0),
      250,
    );
  });

  it("un reintegro no baja el precio de caja y el mínimo se mira solo en lo elegible", () => {
    const rules = parsePaymentPromos([
      {
        id: "modo",
        example: true,
        paymentMethod: "modo",
        kind: "percent",
        amount: 20,
        minPurchase: 10000,
        cap: 8000,
        capPeriod: "month",
        monthlyRemainder: 1000,
        application: "refund",
        excludeNameIncludes: ["cerveza"],
        chains: ["coto"],
      },
    ]);
    const below = quotePaymentPlan([line({ id: "a", store: "coto", name: "Arroz", unitPrice: 4000 })], rules, wednesday);
    assert.equal(below.quotes[0].skippedReason, "below_min_purchase");
    assert.equal(below.quotes[0].netTotal, 4000);
    assert.equal(below.example, true);

    const plan = quotePaymentPlan(
      [
        line({ id: "a", store: "coto", name: "Arroz", unitPrice: 8000 }),
        line({ id: "b", store: "coto", name: "Cerveza rubia", unitPrice: 5000 }),
        line({ id: "c", store: "dia", name: "Arroz", unitPrice: 9000 }),
      ],
      rules,
      wednesday,
    );
    const quote = plan.quotes[0];
    assert.equal(quote.eligibleSubtotal, 8000);
    assert.equal(quote.skippedReason, "below_min_purchase");
    assert.equal(quote.lines.find((item) => item.id === "b")?.excludedReason, "excluded_name");
    assert.equal(quote.lines.find((item) => item.id === "c")?.excludedReason, "other_chain");

    const met = quotePaymentPlan(
      [line({ id: "a", store: "coto", name: "Arroz", unitPrice: 12000, quantity: 1 })],
      rules,
      wednesday,
    );
    assert.equal(met.quotes[0].discount, 1000);
    assert.equal(met.quotes[0].refund, 1000);
    assert.equal(met.quotes[0].atRegisterTotal, 12000);
    assert.equal(met.quotes[0].netTotal, 11000);
    assert.match(met.quotes[0].capNote || "", /monthlyRemainder/);
  });

  it("un miércoles de ejemplo no corre el domingo, y dos medios no se suman", () => {
    const rules = parsePaymentPromos([
      {
        id: "qr",
        paymentMethod: "mercado_pago_qr",
        kind: "percent",
        amount: 10,
        application: "at_register",
        weekdays: [3],
      },
      {
        id: "modo",
        paymentMethod: "modo",
        kind: "fixed",
        amount: 500,
        application: "at_register",
      },
    ]);
    const plan = quotePaymentPlan([line({ id: "a", store: "dia", name: "Leche", unitPrice: 2000 })], rules, sunday);
    assert.equal(plan.quotes.find((quote) => quote.paymentMethod === "mercado_pago_qr")?.skippedReason, "wrong_weekday");
    assert.equal(plan.quotes.find((quote) => quote.paymentMethod === "modo")?.discount, 500);
    assert.equal(plan.quotes.length, 2);
  });

  it("el tope mensual se aplica una vez si la compra se reparte", () => {
    const rules = parsePaymentPromos([
      {
        id: "modo",
        paymentMethod: "modo",
        kind: "percent",
        amount: 20,
        cap: 3000,
        capPeriod: "month",
        application: "refund",
      },
    ]);
    const plan = quotePurchases(
      [
        [line({ id: "a", store: "dia", name: "Arroz", unitPrice: 10000 })],
        [line({ id: "b", store: "vea", name: "Fideos", unitPrice: 10000 })],
      ],
      rules,
      wednesday,
    );
    assert.equal(plan.quotes[0].discount, 3000);
    assert.equal(plan.quotes[0].refund, 3000);
    assert.equal(plan.quotes[0].atRegisterTotal, 20000);
    assert.equal(plan.quotes[0].netTotal, 17000);
    assert.match(plan.quotes[0].capNote || "", /una vez/);
  });

  it("rechaza un porcentaje imposible", () => {
    assert.throws(() => parsePaymentPromos([{ id: "x", paymentMethod: "visa", kind: "percent", amount: 150, application: "at_register" }]), /100/);
  });
});
