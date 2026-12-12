import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { join } from "node:path";
import { fixturesDir } from "../harness/paths.js";
import { compareSnapshots, keysOf, readFixture, replaySearch, snapshotOf, type FixtureFile } from "../harness/tape.js";
import { checkSearch } from "../invariants/check.js";
import { round2 } from "../core/money.js";
import { allStores } from "../stores/registry.js";

interface IndexFile {
  cases: Array<{ id: string; error?: string; products: number }>;
}

function expectUnit(fixture: FixtureFile, pattern: RegExp, amount: number, unit: string) {
  const product = fixture.products.find((item) => pattern.test(item.name) && item.available && item.price != null);
  assert.ok(product, `${fixture.id} no trajo ${pattern}`);
  assert.equal(product?.unit?.unit, unit, product?.name);
  assert.ok(product?.unit && Math.abs(product.unit.amount - amount) < 1e-6, `${product?.name} → ${product?.unit?.amount}`);
  if (product?.price && product.unit) assert.equal(product.unit.pricePerUnit, round2(product.price / amount));
}

describe("cinta dorada", () => {
  it("repite las búsquedas grabadas y no cambia el conjunto de violaciones", async () => {
    const indexPath = join(fixturesDir(), "index.json");
    assert.equal(existsSync(indexPath), true, "Faltan las cintas. Corré npm run fixtures:record");
    const index = JSON.parse(readFileSync(indexPath, "utf8")) as IndexFile;
    const stores = new Map(allStores().map((store) => [store.id, store]));
    for (const entry of index.cases) {
      const fixture = readFixture(entry.id);
      const store = stores.get(fixture.store);
      assert.ok(store, fixture.store);
      if (fixture.error) {
        await assert.rejects(() => replaySearch(store, fixture));
        continue;
      }
      const result = await replaySearch(store, fixture);
      const diffs = compareSnapshots(snapshotOf(result), fixture.products);
      assert.deepEqual(diffs, [], `${fixture.id}\n${diffs.join("\n")}`);
      assert.deepEqual(result.priceRange ?? null, fixture.priceRange);
      assert.deepEqual(keysOf(checkSearch(result)).sort(), [...fixture.violations].sort());
    }

    const pan = readFixture("r13-changomas-pan-panchos");
    expectUnit(pan, /pan lactal para panchos/i, 0.21, "kg");
    const hamburguesa = readFixture("r13-changomas-pan-hamburguesas");
    expectUnit(hamburguesa, /pan lactal para hamburguesas/i, 0.21, "kg");
    const opera = readFixture("r13-carrefour-opera");
    expectUnit(opera, /opera/i, 0.22, "kg");
    const atun = readFixture("r13-changomas-atun-check");
    const chico = atun.products.find((item) => /80\s*g\s*3\s*u/i.test(item.name));
    assert.ok(chico?.unit);
    assert.equal(chico?.unit?.amount, 0.24);
    assert.match(chico?.unit?.specSource || "", /gramaje/i);
    const grande = readFixture("r13-changomas-atun-240").products.find((item) => /240\s*g\s*3\s*u/i.test(item.name));
    assert.equal(grande?.unit?.amount, 0.24);
    assert.notEqual(grande?.unit?.amount, 0.72);

    const pollo = readFixture("r13-dia-pollo");
    for (const pattern of [/naahguets/i, /bocaditos de pollo/i]) {
      const item = pollo.products.find((product) => pattern.test(product.name));
      assert.ok(item, String(pattern));
      assert.equal(item?.unrelated, undefined, item?.name);
    }
    const queso = readFixture("r13-dia-galletitas-queso");
    const traviata = queso.products.find((item) => /kesitas|sabor queso/i.test(item.name));
    assert.ok(traviata);
    assert.equal(traviata?.unrelated, undefined, traviata?.name);
    const yamani = readFixture("r13-dia-yamani").products.find((item) => /yaman[ií] primavera/i.test(item.name));
    assert.ok(yamani);
    assert.equal(yamani?.unrelated, undefined, yamani?.name);
    const te = readFixture("r13-changomas-te");
    const anis = te.products.find((item) => /manzanilla anis/i.test(item.name));
    const comun = te.products.find((item) => /te com[uú]n la virginia 25/i.test(item.name));
    assert.equal(anis?.unit?.amount, 0.025);
    assert.equal(comun?.unit?.amount, 0.05);
  });
});
