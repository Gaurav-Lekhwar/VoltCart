import { readFileSync } from "node:fs";
import { z } from "zod";
import { validateProducts, findMissingImages } from "../src/products/validate.js";

try {
  const file = new URL("../data/products.json", import.meta.url);
  const data = JSON.parse(readFileSync(file, "utf8"));
  const products = validateProducts(data);
  console.log(products.length, "products validated.");

  const missing = findMissingImages(products);
  console.log("Missing or empty image files:", missing.length);
  if (missing.length > 0) {
    console.log(missing.slice(0, 4).join("\n"));
    if (process.argv.includes("--require-images")) {
      throw new Error("Add all image files before seeding.");
    }
  }
} catch (error) {
  console.error(error instanceof z.ZodError ? z.prettifyError(error) : error.message);
  process.exitCode = 1;
}
