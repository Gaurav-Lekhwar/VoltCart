import { csrfSync } from "csrf-sync";
import { rateLimit } from "express-rate-limit";

const { generateToken, isRequestValid } = csrfSync();

export function sendCsrfToken(req, res) {
  res.set("Cache-Control", "no-store");
  res.json({ csrfToken: generateToken(req) });
}

export function protectWrites(req, res, next) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();

  if (req.get("Origin") !== process.env.APP_ORIGIN) {
    return res.status(403).json({
      error: { code: "INVALID_ORIGIN", message: "Origin not allowed.", requestId: req.id },
    });
  }

  if (!isRequestValid(req)) {
    return res.status(403).json({
      error: { code: "INVALID_CSRF", message: "Refresh your CSRF token.", requestId: req.id },
    });
  }

  next();
}

export function authLimit(limit) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    handler(req, res) {
      res.status(429).json({
        error: { code: "RATE_LIMITED", message: "Try again later.", requestId: req.id },
      });
    },
  });
}
