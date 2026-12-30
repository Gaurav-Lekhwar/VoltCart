import { sendMail } from "../mail.js";
import { randomInt, createHmac } from "node:crypto";
import { z } from "zod";
import pool from "../db.js";

function digest(user, code) {
  return createHmac("sha256", process.env.SESSION_SECRET)
    .update("email:" + user.id + ":" + user.email + ":" + code).digest("hex");
}

export async function sendCode(user) {
  if (!process.env.BREVO_API_KEY || !process.env.BREVO_SENDER_EMAIL) return "unavailable";
  const code = String(randomInt(100000, 1000000));
  const hash = digest(user, code);
  // Only one concurrent request can reserve the next send.
  const result = await pool.query(`UPDATE users SET otp_hash=$2, otp_attempts=0,
    otp_expires_at=now()+interval '10 minutes', otp_sent_at=now()
    WHERE id=$1 AND email_verified_at IS NULL
    AND (otp_sent_at IS NULL OR otp_sent_at <= now()-interval '1 minute')`, [user.id,hash]);
  if (!result.rowCount) return "cooldown";
  return sendMail(user.email, "Verify your VoltCart email",
    "Your VoltCart code is " + code + ". It expires in 10 minutes. Never share it. If you did not request this, ignore this email.");
}

export async function resend(req, res) {
  if (req.user.email_verified) return res.json({ verified: true });
  const status = await sendCode(req.user);
  if (status === "sent") return res.json({ sent: true });
  const waiting = status === "cooldown";
  res.status(waiting ? 429 : 503).json({ error: {
    code: waiting ? "OTP_COOLDOWN" : "EMAIL_UNAVAILABLE",
    message: waiting ? "Wait one minute between requests." : "Email delivery unavailable. Try again later.",
    requestId: req.id,
  }});
}

export async function verifyEmail(req, res) {
  const { code } = z.strictObject({ code: z.string().regex(/^\d{6}$/) }).parse(req.body);
  // Check, count attempts and consume the matching code in one atomic update.
  const result = await pool.query(`UPDATE users SET
    otp_attempts=otp_attempts+1,
    email_verified_at=CASE WHEN otp_hash=$2 THEN now() END,
    otp_hash=CASE WHEN otp_hash=$2 OR otp_attempts>=4 THEN NULL ELSE otp_hash END
    WHERE id=$1 AND email_verified_at IS NULL AND otp_hash IS NOT NULL
    AND otp_attempts<5 AND otp_expires_at>now() RETURNING email_verified_at`,
    [req.user.id,digest(req.user,code)]);
  if (!result.rows[0]?.email_verified_at) {
    return res.status(400).json({ error: { code:"INVALID_OTP", message:"Invalid or expired code. Request a new code if needed.", requestId:req.id } });
  }
  res.json({ verified: true });
}

export function requireVerifiedEmail(req, res, next) {
  if (req.user.email_verified) return next();
  res.status(403).json({ error: { code:"EMAIL_UNVERIFIED", message:"Verify your email under Account before checkout.", requestId:req.id } });
}
