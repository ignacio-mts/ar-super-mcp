import { allStores } from "../stores/registry.js";

const query = process.argv[2] || "leche";
const required = new Set(["coto", "changomas", "carrefour"]);

async function main(): Promise<void> {
  const postalCode = process.env.AR_SUPER_POSTAL_CODE || "1425";
  console.log(`Smoke "${query}" CP ${postalCode}`);
  let requiredFailures = 0;
  for (const store of allStores()) {
    const started = Date.now();
    try {
      const result = await store.search(query, { postalCode, limit: 3 });
      const elapsed = Date.now() - started;
      const first = result.products[0];
      if (!first) {
        console.log(`FAIL ${store.id} 0 resultados en ${elapsed} ms`);
        if (required.has(store.id)) requiredFailures += 1;
        continue;
      }
      const promo = first.promos[0]?.label ? ` promo="${first.promos[0].label}"` : "";
      const unit = first.sizeFromName ? ` ${first.sizeFromName.amount} ${first.sizeFromName.unit} (${first.sizeFromName.source})` : "";
      console.log(
        `OK   ${store.id} n=${result.products.length} ${elapsed} ms | ${first.name} $${first.price} ean=${first.ean || "-"} stock=${first.stockReliable ? first.stock : "n/d"}${unit}${promo}`,
      );
      for (const product of result.products.slice(1)) {
        console.log(`     - ${product.name} $${product.price} ean=${product.ean || "-"}`);
      }
    } catch (error) {
      const elapsed = Date.now() - started;
      console.log(`FAIL ${store.id} ${elapsed} ms ${error instanceof Error ? error.message : error}`);
      if (required.has(store.id)) requiredFailures += 1;
    }
  }
  if (requiredFailures > 0) {
    console.log(`Smoke incompleto: ${requiredFailures} cadena(s) obligatoria(s) fallaron`);
    process.exit(1);
  }
  console.log("Smoke ok en Coto, ChangoMás y Carrefour");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
