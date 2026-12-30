import express from "express";
import {history} from "./orders/history.js";
import {checkout} from "./orders/checkout.js";
import {paymentMode} from "./razorpay.js";
import {verify,webhook,mockPayment} from "./orders/payments.js";
import { products } from "./products/routes.js";
import { cart } from "./cart/routes.js";
import helmet from "helmet";
import { authLimit, protectWrites, sendCsrfToken } from "./middleware/security.js";
import { randomUUID } from "node:crypto";
import { forgotPassword, resetPassword } from "./auth/reset.js";
import { saveProfile } from "./auth/profile.js";
import register from "./auth/register.js";
import { resend, verifyEmail, requireVerifiedEmail } from "./auth/verification.js";
import login from "./auth/login.js";
import logout from "./auth/logout.js";
import requireAuth from "./middleware/requireAuth.js";
import sessionMiddleware from "./auth/session.js";
import pool from "./db.js";
import { migrationFiles } from "./migrations.js";

const app = express();
// Trust only the configured number of reverse proxies, never arbitrary forwarded headers.
const hops = process.env.TRUST_PROXY_HOPS ?? "0";
if (!/^[0-9]$/.test(hops)) throw Error("Invalid TRUST_PROXY_HOPS");
app.set("trust proxy", Number(hops));

const localHttp = process.env.APP_ORIGIN.startsWith("http:");
app.use(helmet({
  strictTransportSecurity: !localHttp,
  contentSecurityPolicy: {
    directives: {
      upgradeInsecureRequests: localHttp ? null : [],
      frameAncestors: ["'none'"],
      scriptSrc: ["'self'", "https://checkout.razorpay.com"],
      frameSrc: ["'self'", "https://api.razorpay.com", "https://checkout.razorpay.com"],
      connectSrc: ["'self'", "https://*.razorpay.com"],
    },
  },
}));

app.use((req, res, next) => {
  req.id = randomUUID();
  res.set("X-Request-Id", req.id);
  next();
});

app.use(express.static("public", { index: "index.html" }));
app.post("/api/v1/webhooks/razorpay", express.raw({type:"application/json",limit:"128kb"}), webhook);
app.use(express.json({ limit: "16kb" }));

app.use("/api/v1", sessionMiddleware, protectWrites);
app.use("/api/v1/products", products);
app.use("/api/v1/cart", cart);
app.use("/api/v1/orders", history);
app.post("/api/v1/checkout",requireAuth,requireVerifiedEmail,authLimit(30),checkout);
app.post("/api/v1/auth/profile", requireAuth, authLimit(20), saveProfile);
app.post("/api/v1/auth/resend-otp", requireAuth, authLimit(5), resend);
app.post("/api/v1/auth/verify-email", requireAuth, authLimit(20), verifyEmail);
if(paymentMode==="mock")app.post("/api/v1/payments/mock",requireAuth,requireVerifiedEmail,authLimit(30),mockPayment);
app.post("/api/v1/payments/verify",requireAuth,verify);
app.get("/api/v1/auth/csrf", authLimit(60), sendCsrfToken);
app.post("/api/v1/auth/forgot-password", authLimit(5), forgotPassword);
app.post("/api/v1/auth/reset-password", authLimit(10), resetPassword);
app.post("/api/v1/auth/register", authLimit(5), register);
app.post("/api/v1/auth/login", authLimit(10), login);
app.post("/api/v1/auth/logout", logout);
app.get("/api/v1/auth/me", requireAuth, (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({ user: req.user });
});

app.use("/api/v1", (req, res) => {
  res.status(404).json({error:{code:"ROUTE_NOT_FOUND", message:"API route not found.", requestId:req.id}});
});

app.get("/health", (req, res) => {
  res.json({ status: "ok" });
});

app.get("/ready", async (req, res) => {
  try {
    const result = await pool.query("SELECT filename FROM schema_migrations");
    const applied = result.rows.map((row) => row.filename);
    if (migrationFiles.some((file) => !applied.includes(file))) {
      return res.status(503).json({ status: "migrations pending" });
    }
    res.json({ status: "ready" });
  } catch (error) {
    if (error.code === "42P01") {
      return res.status(503).json({ status: "migrations pending" });
    }
    res.status(503).json({ status: "database unavailable" });
  }
});

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.orderCode) return res.status(error.status).json({error:{code:error.orderCode,message:error.message,requestId:req.id}});
  if (error.name === "ZodError" || error.message === "INVALID_FILTER") {
    return res.status(400).json({error:{code:"INVALID_INPUT",message:"Check the values you entered.",requestId:req.id}});
  }

  if (error.status >= 400 && error.status < 500) {
    return res.status(error.status).json({
      error: { code: "INVALID_BODY", message: "Invalid request body.", requestId: req.id },
    });
  }

  console.error("Request failed", req.id, error.code || error.name);
  if (["ECONNREFUSED", "ETIMEDOUT", "ECONNRESET", "57P01", "57P03", "53300"].includes(error.code)) {
    return res.status(503).json({
      error: { code: "DATABASE_UNAVAILABLE", message: "Please try again later.", requestId: req.id },
    });
  }

  res.status(500).json({
    error: { code: "SERVER_ERROR", message: "Unable to process request.", requestId: req.id },
  });
});

export default app;
