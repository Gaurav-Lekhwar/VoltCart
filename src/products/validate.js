import { statSync } from "node:fs";
import { z } from "zod";

const text = z.string().trim().min(1).regex(/^[^\0]+$/);
const positiveInteger = z.int().positive();

const commonFields = {
  sku: z.string().regex(/^[A-Z0-9_-]{1,64}$/),
  brand: text,
  name: text,
  description: text,
  // StockFlow accepts up to ten rupee digits and two decimal places.
  price_paise: positiveInteger.max(999_999_999_999),
  price_type: z.literal("demo"),
  source_url: z.httpUrl(),
  image_url: z.string(),
  alternate_image_url: z.string(),
};

const productSchema = z.discriminatedUnion("category", [
  z.strictObject({
    ...commonFields,
    category: z.literal("smartphone"),
    specifications: z.strictObject({
      ram_gb: positiveInteger,
      storage_gb: positiveInteger,
      battery_mah: positiveInteger,
      charging_watts: z.number().positive(),
      supports_5g: z.boolean(),
    }),
  }),
  z.strictObject({
    ...commonFields,
    category: z.literal("laptop"),
    specifications: z.strictObject({
      ram_gb: positiveInteger,
      ssd_gb: positiveInteger,
      processor: text,
      graphics: text,
      screen_inches: z.number().positive(),
    }),
  }),
  z.strictObject({
    ...commonFields,
    category: z.literal("audio"),
    specifications: z.strictObject({
      form_factor: z.enum(["earbuds", "headphones"]),
      wireless: z.boolean(),
      anc: z.boolean(),
      battery_hours: z.number().positive(),
    }),
  }),
]);

export function validateProducts(data) {
  const products = z.array(productSchema).min(1).parse(data);
  const skus = new Set();
  for (const product of products) {
    const { sku } = product;
    if (skus.has(sku)) throw new Error("Duplicate SKU: " + sku);
    skus.add(sku);

    const folder = "/images/products/" + sku + "/";
    if (product.image_url !== folder + "front.webp" ||
        product.alternate_image_url !== product.image_url && product.alternate_image_url !== folder + "alternate.webp") {
      throw new Error("Incorrect image paths for " + sku);
    }
  }

  return products;
}

export function findMissingImages(products) {
  const missing = [];
  for (const product of products) {
    for (const path of new Set([product.image_url, product.alternate_image_url])) {
      const file = new URL("../../public" + path, import.meta.url);
      const info = statSync(file, { throwIfNoEntry: false });
      if (!info?.isFile() || info.size === 0) missing.push(path);
    }
  }
  return missing;
}
