import { readFileSync } from "node:fs";
import { validateProducts, findMissingImages } from "../src/products/validate.js";

function catalogue() {
  const file = new URL("../data/products.json", import.meta.url);
  return JSON.parse(readFileSync(file, "utf8"));
}

test("the current catalogue has valid products", () => {
  expect(validateProducts(catalogue())).toHaveLength(catalogue().length);
  expect(findMissingImages(catalogue())).toEqual([]);
});

test("rejects empty catalogues and duplicate SKUs", () => {
  const products = catalogue();
  expect(() => validateProducts([])).toThrow();
  products[1].sku = products[0].sku;
  expect(() => validateProducts(products)).toThrow("Duplicate SKU");
});

test("allows a small catalogue in one category", () => {
  expect(validateProducts([catalogue()[0]])).toHaveLength(1);
});

test.each([0, -10, 1.5, "100", 1_000_000_000_000])("rejects invalid price %p", price => {
  const products = catalogue();
  products[0].price_paise = price;
  expect(() => validateProducts(products)).toThrow();
});

test.each([
  ["smartphone", "supports_5g", "true"],
  ["laptop", "screen_inches", 0],
  ["audio", "form_factor", "tablet"],
])("checks %s specifications", (category, field, value) => {
  const products = catalogue();
  products.find(p => p.category === category).specifications[field] = value;
  expect(() => validateProducts(products)).toThrow();
});

test("rejects blank names and missing product sources", () => {
  const products = catalogue();
  products[0].name = " ";
  delete products[1].source_url;
  expect(() => validateProducts(products)).toThrow();
});

test("rejects a different product's image path", () => {
  const products = catalogue();
  products[0].image_url = products[1].image_url;
  expect(() => validateProducts(products)).toThrow("Incorrect image paths");
});

test("reports both missing images without creating files", () => {
  const image_url = "/images/products/TEST-MISSING/front.webp";
  const alternate_image_url = "/images/products/TEST-MISSING/alternate.webp";
  expect(findMissingImages([{ image_url, alternate_image_url }])).toEqual([image_url, alternate_image_url]);
});
