import argon2 from "argon2";
import { z } from "zod";
import pool from "../db.js";

const loginSchema = z.strictObject({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  password: z.string().min(1).max(128),
});

export default async function login(req, res, next) {
  const result = loginSchema.safeParse(req.body);
  if (!result.success) {
    return res.status(400).json({
      error: {
        code: "INVALID_LOGIN",
        message: "Enter a valid email and password.",
        requestId: req.id,
      },
    });
  }

  const { email, password } = result.data;
  const users = await pool.query(
    "SELECT id, name, email, password_hash, email_verified_at FROM users WHERE email = $1",
    [email],
  );
  const user = users.rows[0];

  if (!user || !(await argon2.verify(user.password_hash, password))) {
    return res.status(401).json({
      error: {
        code: "INVALID_CREDENTIALS",
        message: "Incorrect email or password.",
        requestId: req.id,
      },
    });
  }

  // Replace the previous session ID before attaching the signed-in user.
  req.session.regenerate((error) => {
    if (error) return next(error);

    req.session.userId = user.id;
    req.session.save((saveError) => {
      if (saveError) return next(saveError);

      res.json({ user: { id: user.id, name: user.name, email: user.email, email_verified: !!user.email_verified_at } });
    });
  });
}
