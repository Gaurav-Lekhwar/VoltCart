import { jest } from "@jest/globals";

process.env.STOCKFLOW_BASE_URL = "http://stockflow:3000";
process.env.STOCKFLOW_CHECKOUT_TOKEN = "test-only-token-".repeat(3);
process.env.WAREHOUSE_ID = "7";
const { getProduct, getInventory } = await import("../src/stockflow.js");

beforeEach(() => {
  jest.spyOn(global, "fetch").mockRejectedValue(new Error("Unexpected request"));
});

afterEach(() => jest.restoreAllMocks());

test("product lookup sends the checkout token and preserves decimal prices", async () => {
  const product = { id: "2", name: "Headphones", sku: "HP-1", categoryId: "4", price: "799.00" };
  fetch.mockResolvedValueOnce(Response.json({ items: [product], nextCursor: null }));
  expect(await getProduct("HP-1")).toEqual(product);
  const [url, options] = fetch.mock.calls[0];
  expect(url.href).toBe("http://stockflow:3000/api/v1/products?sku=HP-1");
  expect(options.headers.Authorization).toBe("Bearer " + process.env.STOCKFLOW_CHECKOUT_TOKEN);
  expect(options.redirect).toBe("error");
});

test("a missing product differs from an unavailable API", async () => {
  fetch.mockResolvedValueOnce(Response.json({ items: [], nextCursor: null }));
  expect(await getProduct("UNKNOWN")).toBeNull();
  fetch.mockResolvedValueOnce(new Response(null, { status: 401 }));
  await expect(getProduct("HP-1")).rejects.toMatchObject({ stockFlowStatus: 401 });
});

test("zero is valid stock, but a different warehouse is rejected", async () => {
  const balance = { sku: "HP-1", warehouseId: "7", quantity: 0, updatedAt: null };
  fetch.mockResolvedValueOnce(Response.json(balance));
  expect(await getInventory("HP-1")).toEqual(balance);
  expect(fetch.mock.calls[0][0].searchParams.get("warehouseId")).toBe("7");
  fetch.mockResolvedValueOnce(Response.json({ ...balance, warehouseId: "8" }));
  await expect(getInventory("HP-1")).rejects.toThrow("Invalid StockFlow inventory");
});

test("timeouts and connection failures never return zero stock", async () => {
  fetch.mockRejectedValueOnce(new DOMException("Expired", "TimeoutError"));
  await expect(getInventory("HP-1")).rejects.toThrow("timed out");
  await expect(getInventory("HP-1")).rejects.toThrow("Could not read");
});

test("invalid SKUs are rejected before making a request", async () => {
  await expect(getProduct("invalid sku")).rejects.toThrow();
  expect(fetch).not.toHaveBeenCalled();
});
