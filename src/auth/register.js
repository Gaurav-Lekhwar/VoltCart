import argon2 from "argon2";
import { sendCode } from "./verification.js";
import { z } from "zod";
import pool from "../db.js";

const registrationSchema = z.strictObject({
  name: z.string().trim().min(1).max(100).regex(/^[^\x00-\x1F\x7F]+$/),
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  password: z.string().min(12).max(128).refine((value) => value.trim().length > 0),
});

export default async function register(req, res) {
  const result = registrationSchema.safeParse(req.body);
  if (!result.success) {
    return res.status(400).json({
      error: {
        code: "INVALID_REGISTRATION",
        message: "Provide a name, a valid email and a password of 12 to 128 characters.",
        requestId: req.id,
      },
    });
  }

  const { name, email, password } = result.data;
  const passwordHash = await argon2.hash(password, { type: argon2.argon2id });

  // The unique email constraint also protects against simultaneous signups.
  const user = await pool.query(
    `INSERT INTO users (name, email, password_hash)
     VALUES ($1, $2, $3)
     ON CONFLICT (email) DO NOTHING
     RETURNING id, name, email`,
    [name, email, passwordHash],
  );

  if (user.rowCount === 0) {
    return res.status(409).json({
      error: {
        code: "EMAIL_IN_USE",
        message: "This email is already registered.",
        requestId: req.id,
      },
    });
  }

  const verification = await sendCode(user.rows[0]);
  res.status(201).json({ user: user.rows[0], verification });
}
