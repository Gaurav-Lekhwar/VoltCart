import "dotenv/config";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";

// Only the disposable Docker Compose database is allowed here.
const testUrl = new URL(process.env.TEST_DATABASE_URL);
if (
  process.env.NODE_ENV !== "test" ||
  testUrl.protocol !== "postgresql:" ||
  testUrl.host !== "test-db:5432" ||
  testUrl.pathname !== "/voltcart_test" ||
  testUrl.search ||
  testUrl.href === process.env.DATABASE_URL
) {
  throw new Error("Tests require the isolated VoltCart test database.");
}

process.env.DATABASE_URL = testUrl.href;
process.env.DIRECT_DATABASE_URL = testUrl.href;
process.env.APP_ORIGIN = "http://localhost:3001";
process.env.STOCKFLOW_BASE_URL = "http://stockflow:3000";
process.env.STOCKFLOW_CHECKOUT_TOKEN = "local-test-token".repeat(3);
process.env.WAREHOUSE_ID = "1";
process.env.PAYMENT_MODE = "razorpay";
process.env.BREVO_API_KEY = "";
process.env.BREVO_SENDER_EMAIL = "";
process.env.SESSION_SECRET = randomBytes(32).toString("hex");

execFileSync(process.execPath, ["scripts/migrate.js"], { env: process.env });
