import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import pool from "../db.js";

const secret = process.env.SESSION_SECRET;
if (!secret || secret.trim().length < 32) {
  throw new Error("SESSION_SECRET must contain at least 32 characters.");
}

const PgStore = connectPgSimple(session);
const store = new PgStore({
  pool,
  tableName: "sessions",
});

export const cookieName = "voltcart.sid";
export const cookieOptions = {
  path: "/",
  httpOnly: true,
  sameSite: "lax",
  secure: new URL(process.env.APP_ORIGIN).protocol === "https:",
};

export default session({
  name: cookieName,
  secret,
  store,
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: {
    ...cookieOptions,
    maxAge: 24 * 60 * 60 * 1000,
  },
});
