import { randomInt, createHmac } from "node:crypto";
import argon2 from "argon2";
import { z } from "zod";
import pool from "../db.js";
import { sendMail } from "../mail.js";

const emailField = z.string().trim().toLowerCase().max(254).pipe(z.email());

function digest(email, code) {
  return createHmac("sha256", process.env.SESSION_SECRET)
    .update("reset:" + email + ":" + code).digest("hex");
}

export async function forgotPassword(req, res) {
  const { email } = z.strictObject({ email: emailField }).parse(req.body);
  if (!process.env.BREVO_API_KEY || !process.env.BREVO_SENDER_EMAIL) {
    return res.status(503).json({ error: { code: "EMAIL_UNAVAILABLE",
      message: "Email delivery is unavailable.", requestId: req.id } });
  }
  const code = String(randomInt(100000, 1000000));
  const result = await pool.query(`UPDATE users SET reset_hash=$2, reset_sent_at=now(), reset_attempts=0
    WHERE email=$1 AND (reset_sent_at IS NULL OR reset_sent_at <= now()-interval '1 minute')`,
    [email, digest(email, code)]);
  // Reply before contacting Brevo so delivery time cannot reveal registered emails.
  res.status(202).json({ accepted: true });
  if (result.rowCount) {
    await sendMail(email, "Reset your VoltCart password",
      "Your password reset code is " + code + ". It expires in 10 minutes. Never share it. If you did not request this, ignore this email.");
  }
}

export async function resetPassword(req, res) {
  const { email, code, password } = z.strictObject({
    email: emailField,
    code: z.string().regex(/^\d{6}$/),
    password: z.string().min(12).max(128).refine(value => value.trim().length > 0),
  }).parse(req.body);
  const hash = digest(email, code);
  const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
  // Consume the code, update the password and revoke sessions atomically.
  const result = await pool.query(`WITH attempted AS (
    UPDATE users SET reset_attempts=reset_attempts+1,
      password_hash=CASE WHEN reset_hash=$2 THEN $3 ELSE password_hash END,
      updated_at=CASE WHEN reset_hash=$2 THEN now() ELSE updated_at END,
      reset_hash=CASE WHEN reset_hash=$2 OR reset_attempts>=4 THEN NULL ELSE reset_hash END
    WHERE email=$1 AND reset_hash IS NOT NULL AND reset_attempts<5
      AND reset_sent_at > now()-interval '10 minutes'
    RETURNING id, password_hash=$3 AS changed
  ), revoked AS (
    DELETE FROM sessions USING attempted
    WHERE attempted.changed AND sessions.sess->>'userId'=attempted.id::text
  ) SELECT id FROM attempted WHERE changed`, [email, hash, passwordHash]);
  if (!result.rowCount) {
    return res.status(400).json({ error: { code: "INVALID_RESET_CODE",
      message: "Invalid or expired reset code. Request another if needed.", requestId: req.id } });
  }
  res.json({ reset: true });
  await sendMail(email, "VoltCart password changed",
    "Your password was reset and existing sessions were signed out. If this was unexpected, secure your email and reset your password immediately.");
}
