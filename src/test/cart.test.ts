import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { before, describe, it } from "node:test";
import {
  assertConfirmation,
  cartFingerprint,
  emptyCart,
  itemFromProduct,
  prepareCheckout,
  saveCart,
} from "../core/cart.js";
import type { Product } from "../core/types.js";

before(() => {
  process.env.AR_SUPER_DATA_DIR = mkdtempSync(join(tmpdir(), "ar-super-"));
});

function sample(): Product {
  return {
    store: "carrefour",
    id: "660931",
    skuId: "92296",
    name: "Yerba mate Natura 500 g.",
    ean: "7791234567890",
    url: "https://www.carrefour.com.ar/yerba/p",
    price: 2200,
    listPrice: 2200,
    currency: "ARS",
    available: true,
    stockReliable: true,
    promos: [{ label: "Tarjeta Carrefour 15%", kind: "payment", percentOff: 15 }],
    unit: { amount: 0.5, unit: "kg", pricePerUnit: 4400, label: "$4.400/kg" },
  };
}

describe("confirmación de checkout", () => {
  it("exige token y confirm=true, y nunca marca el pedido como hecho", () => {
    const cart = emptyCart("carrefour");
    cart.items.push(itemFromProduct(sample(), 1));
    saveCart(cart);
    const preview = prepareCheckout(cart, "Carrefour", [{ label: "Carrito", url: "https://www.carrefour.com.ar/checkout" }]);
    assert.match(preview.summary, /NO hace el pedido/);
    assert.equal(preview.cartFingerprint, cartFingerprint(cart));

    const missing = assertConfirmation("carrefour", cart, preview.token, false);
    assert.equal(missing.ok, false);
    assert.equal(missing.orderPlaced, false);

    const wrong = assertConfirmation("carrefour", cart, "NO-ES", true);
    assert.equal(wrong.ok, false);

    const ok = assertConfirmation("carrefour", cart, preview.token, true);
    assert.equal(ok.ok, true);
    assert.equal(ok.orderPlaced, false);

    const reused = assertConfirmation("carrefour", cart, preview.token, true);
    assert.equal(reused.ok, false);
  });

  it("rechaza el token si cambió la cantidad", () => {
    const cart = emptyCart("dia");
    cart.items.push(itemFromProduct({ ...sample(), store: "dia" }, 1));
    saveCart(cart);
    const preview = prepareCheckout(cart, "Día", []);
    cart.items[0]!.quantity = 3;
    const changed = assertConfirmation("dia", cart, preview.token, true);
    assert.match(changed.message, /cambió/);
    assert.equal(changed.orderPlaced, false);
  });
});
