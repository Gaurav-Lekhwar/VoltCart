import { jest } from "@jest/globals";

process.env.STOCKFLOW_BASE_URL = "http://stockflow:3000";
process.env.WAREHOUSE_ID = "1";
process.env.SMARTPHONE_CATEGORY_ID = "11";
process.env.LAPTOP_CATEGORY_ID = "12";
process.env.AUDIO_CATEGORY_ID = "13";
const { seedStockFlow } = await import("../scripts/seed-stockflow.js");

const product = { sku: "MOB01", name: "Test phone", category: "smartphone", price_paise: 79905 };
const registered = { id: "1", sku: "MOB01", name: "Test phone", categoryId: "11", price: "799.05" };

beforeEach(() => {
  process.env.STOCKFLOW_OPS_TOKEN = "test-operations-".repeat(3);
  jest.spyOn(global, "fetch").mockRejectedValue(new Error("Unexpected request"));
});

afterEach(() => jest.restoreAllMocks());

test("missing operations credentials stop the seed before any API calls", async () => {
  delete process.env.STOCKFLOW_OPS_TOKEN;
  await expect(seedStockFlow([product])).rejects.toThrow("STOCKFLOW_OPS_TOKEN");
  expect(fetch).not.toHaveBeenCalled();
});

test("a lost product response is resolved by SKU before opening stock", async () => {
  fetch.mockResolvedValueOnce(Response.json({ items: [], nextCursor: null }))
    .mockRejectedValueOnce(new Error("Lost response"))
    .mockResolvedValueOnce(Response.json({ items: [registered], nextCursor: null }))
    .mockResolvedValueOnce(Response.json({ receiptId: "9", balanceAfter: 10 }));

  await seedStockFlow([product]);
  expect(fetch).toHaveBeenCalledTimes(4);
  expect(JSON.parse(fetch.mock.calls[1][1].body).price).toBe("799.05");
  expect(fetch.mock.calls[3][1].headers.Authorization).toBe("Bearer " + process.env.STOCKFLOW_OPS_TOKEN);
});

test("a different product at the same SKU blocks restocking", async () => {
  const other = { ...registered, name: "Another phone" };
  fetch.mockResolvedValueOnce(Response.json({ items: [other], nextCursor: null }));
  await expect(seedStockFlow([product])).rejects.toThrow("do not match");
  expect(fetch).toHaveBeenCalledTimes(1);
});

test("a rerun after a lost receipt uses the same delivery reference and quantity", async () => {
  const page = { items: [registered], nextCursor: null };
  fetch.mockResolvedValueOnce(Response.json(page))
    .mockRejectedValueOnce(new Error("Lost receipt"))
    .mockResolvedValueOnce(Response.json(page))
    .mockResolvedValueOnce(Response.json({ receiptId: "9", balanceAfter: 10 }));
  await expect(seedStockFlow([product])).rejects.toThrow("MOB01");
  await seedStockFlow([product]);

  const first = fetch.mock.calls[1][1].body;
  expect(fetch.mock.calls[3][1].body).toBe(first);
  expect(JSON.parse(first)).toEqual({
    receiptRef: "vc-v1-W1-MOB01", warehouseId: "1", sku: "MOB01", quantity: 10,
  });
});
