import pool from "../db.js";

export default async function requireAuth(req, res, next) {
  const userId = req.session.userId;
  if (userId) {
    const result = await pool.query(
      "SELECT id, name, email, address, email_verified_at IS NOT NULL AS email_verified FROM users WHERE id = $1",
      [userId],
    );

    if (result.rowCount === 1) {
      req.user = result.rows[0];
      return next();
    }
  }

  res.status(401).json({
    error: {
      code: "AUTH_REQUIRED",
      message: "Please log in to continue.",
      requestId: req.id,
    },
  });
}
