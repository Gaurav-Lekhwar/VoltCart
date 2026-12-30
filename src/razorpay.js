import Razorpay from "razorpay";
import utils from "razorpay/dist/utils/razorpay-utils.js";
import {orderError} from "./orders/db.js";

export const paymentMode = process.env.PAYMENT_MODE || "razorpay";
if (!["mock", "razorpay"].includes(paymentMode)) throw Error("Invalid PAYMENT_MODE");
const origin = new URL(process.env.APP_ORIGIN);
const hosted = process.env.NODE_ENV === "production" || !["localhost", "127.0.0.1"].includes(origin.hostname);
if (hosted && (origin.protocol !== "https:" || origin.origin !== process.env.APP_ORIGIN)) {
  throw Error("Set APP_ORIGIN to the exact public HTTPS origin.");
}
if (hosted && paymentMode === "mock" && process.env.ALLOW_PUBLIC_MOCK !== "true") {
  throw Error("Public mock checkout requires ALLOW_PUBLIC_MOCK=true and isolated demo inventory.");
}

const key = process.env.RAZORPAY_KEY_ID;
const secret = process.env.RAZORPAY_KEY_SECRET;
const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
if (key && !key.startsWith("rzp_test_")) throw new Error("VoltCart requires Razorpay test keys.");
export function requireGateway() {
  if (!key || !secret || !webhookSecret || secret === webhookSecret) {
    throw orderError(503,"PAYMENT_CONFIG","Test payments are unavailable.");
  }
}
let client;
function sdk() {
  requireGateway();
  if (!client) {
    client = new Razorpay({key_id:key,key_secret:secret});
    client.api.rq.defaults.timeout = 8000;
  }
  return client;
}
export const gateway = {
  key,
  create: options => sdk().orders.create(options),
  order: id => sdk().orders.fetch(id),
  payment: id => sdk().payments.fetch(id),
  payments: id => sdk().orders.fetchPayments(id),
  callback: (order_id,payment_id,signature) => utils.validatePaymentVerification({order_id,payment_id},signature,secret),
  webhook: (body,signature) => !!webhookSecret && !!signature && utils.validateWebhookSignature(body,signature,webhookSecret),
};
