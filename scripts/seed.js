import { readFileSync } from "node:fs";
import { validateProducts, findMissingImages } from "../src/products/validate.js";
import { seedStockFlow } from "./seed-stockflow.js";
import { syncCatalogue } from "./sync-catalogue.js";
import pool from "../src/db.js";

try {
  const file = new URL("../data/products.json", import.meta.url);
  const products = validateProducts(JSON.parse(readFileSync(file, "utf8")));
  const missing = findMissingImages(products);
  if (missing.length) {
    throw new Error(`${missing.length} missing or empty images. No seed requests sent.`);
  }

  const confirmed = await seedStockFlow(products);
  await syncCatalogue(confirmed);
  console.log("StockFlow products and opening receipts verified:", products.length);
} catch (error) {
  console.error("Seed stopped:", error.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
