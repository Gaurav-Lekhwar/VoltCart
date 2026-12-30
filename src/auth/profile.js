import { z } from "zod";
import pool from "../db.js";

export async function saveProfile(req, res) {
  const { name, address } = z.strictObject({
    name: z.string().trim().min(1).max(100).regex(/^[^\x00-\x1F\x7F]+$/),
    address: z.string().trim().max(500).regex(/^[^\x00]+$/),
  }).parse(req.body);
  await pool.query("UPDATE users SET name=$2,address=$3,updated_at=now() WHERE id=$1",
    [req.user.id, name, address]);
  res.json({ name, address });
}
