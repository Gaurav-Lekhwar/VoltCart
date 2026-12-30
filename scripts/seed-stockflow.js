import { getProduct, stockFlowRequest } from "../src/stockflow.js";

const openingQuantity = 10;

function formatPrice(paise) {
  const digits = String(paise).padStart(3, "0");
  return digits.slice(0, -2) + "." + digits.slice(-2);
}

async function registerProduct(product, apiToken) {
  try {
    await stockFlowRequest("products", { body: product, apiToken });
  } catch (error) {
    // A concurrent seed or a lost response may mean the SKU already exists.
    if (error.stockFlowStatus && error.stockFlowStatus !== 409 && error.stockFlowStatus < 500) {
      throw error;
    }
  }
  return getProduct(product.sku, apiToken);
}

export async function seedStockFlow(products) {
  const apiToken = process.env.STOCKFLOW_OPS_TOKEN;
  const warehouseId = process.env.WAREHOUSE_ID;
  const categoryIds = {
    smartphone: process.env.SMARTPHONE_CATEGORY_ID,
    laptop: process.env.LAPTOP_CATEGORY_ID,
    audio: process.env.AUDIO_CATEGORY_ID,
  };

  if (!apiToken || apiToken === process.env.STOCKFLOW_CHECKOUT_TOKEN) {
    throw new Error("Supply a separate STOCKFLOW_OPS_TOKEN for this seed command.");
  }
  const ids = Object.values(categoryIds);
  if (new Set(ids).size !== 3 || ids.some(id => !/^[1-9]\d*$/.test(id))) {
    throw new Error("Set three distinct StockFlow category IDs.");
  }

  const confirmed = [];
  for (const product of products) {
    const { sku, name, category, price_paise } = product;
    const categoryId = categoryIds[category];
    const price = formatPrice(price_paise);
    try {
      let existing = await getProduct(sku, apiToken);
      if (!existing) {
        existing = await registerProduct({ sku, name, categoryId, price }, apiToken);
      }
      if (!existing || existing.name !== name || existing.categoryId !== categoryId) {
        throw new Error("Product details do not match StockFlow. Check the SKU and category.");
      }

      // Replay the original delivery, even if the current balance has fallen after sales.
      const receipt = await stockFlowRequest("inventory/restock", {
        apiToken,
        body: {
          receiptRef: `vc-v1-W${warehouseId}-${sku}`,
          warehouseId,
          sku,
          quantity: openingQuantity,
        },
      });
      if (!receipt?.receiptId || !Number.isInteger(receipt.balanceAfter)) {
        throw new Error("Invalid StockFlow receipt.");
      }
      confirmed.push({ ...product, price_paise: Number(existing.price.replace(".", "")) });
    } catch (error) {
      throw new Error(`${sku}: ${error.message}`);
    }
  }
  return confirmed;
}
