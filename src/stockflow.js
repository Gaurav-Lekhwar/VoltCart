import "dotenv/config";
import { z } from "zod";

const baseUrl = process.env.STOCKFLOW_BASE_URL;
const token = process.env.STOCKFLOW_CHECKOUT_TOKEN;
const warehouseId = process.env.WAREHOUSE_ID;
const id = z.string().regex(/^[1-9]\d{0,18}$/);
const skuCode = z.string().regex(/^[A-Z0-9_-]{1,64}$/);

export function checkStockFlowConfig(apiToken = token) {
  if (!URL.canParse(baseUrl) || !apiToken || apiToken.length < 32 || /\s/.test(apiToken)
      || !id.safeParse(warehouseId).success) {
    throw new Error("Check STOCKFLOW_BASE_URL, the StockFlow service token and WAREHOUSE_ID.");
  }

  const url = new URL(baseUrl);
  const local = ["localhost", "127.0.0.1", "host.docker.internal", "stockflow"].includes(url.hostname);
  const hosted = process.env.NODE_ENV === "production" || process.env.APP_ORIGIN?.startsWith("https://");
  if (hosted && (local || url.protocol !== "https:")) {
    throw Error("Hosted VoltCart requires a reachable HTTPS STOCKFLOW_BASE_URL.");
  }
  if (url.username || url.password || url.pathname !== "/" || url.search || url.hash ||
      (url.protocol !== "https:" && !(local && url.protocol === "http:"))) {
    throw new Error("Use a local or HTTPS StockFlow server URL without a path.");
  }
}

export async function stockFlowRequest(path, { params, body, rawBody, key, apiToken = token }) {
  checkStockFlowConfig(apiToken);
  const url = new URL("/api/v1/" + path, baseUrl);
  if (params) url.search = new URLSearchParams(params);
  const headers = { Authorization: "Bearer " + apiToken };
  if (key) headers["Idempotency-Key"] = key;
  if (body || rawBody) headers["Content-Type"] = "application/json";

  try {
    const response = await fetch(url, {
      method: body || rawBody ? "POST" : "GET",
      headers,
      body: rawBody ?? JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      const error = new Error("StockFlow returned HTTP " + response.status);
      error.stockFlowStatus = response.status;
      error.providerCode = (await response.json().catch(() => ({}))).error?.code;
      throw error;
    }
    return await response.json();
  } catch (error) {
    if (error.stockFlowStatus) throw error;
    if (error.name === "TimeoutError") throw new Error("StockFlow request timed out.");
    throw new Error("Could not read a response from StockFlow.");
  }
}

export async function getProduct(sku, apiToken = token) {
  skuCode.parse(sku);
  const data = await stockFlowRequest("products", { params: { sku }, apiToken });
  const result = z.object({
    items: z.array(z.object({
      id,
      sku: z.literal(sku),
      name: z.string().min(1),
      categoryId: id,
      price: z.string().regex(/^\d{1,10}\.\d{2}$/),
    })).max(1),
    nextCursor: z.null(),
  }).safeParse(data);

  if (!result.success) throw new Error("Invalid StockFlow product response.");
  return result.data.items[0] ?? null;
}

export async function getInventory(sku) {
  skuCode.parse(sku);
  const data = await stockFlowRequest("inventory", { params: { warehouseId, sku } });
  const result = z.object({
    sku: z.literal(sku),
    warehouseId: z.literal(warehouseId),
    quantity: z.int().nonnegative(),
    updatedAt: z.iso.datetime().nullable(),
  }).safeParse(data);

  if (!result.success) throw new Error("Invalid StockFlow inventory response.");
  return result.data;
}
