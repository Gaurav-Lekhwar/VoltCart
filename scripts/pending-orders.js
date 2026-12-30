import pool from "../src/db.js";
try {
  console.table((await pool.query(`SELECT id,status,attempts,last_error,next_retry_at,razorpay_receipt FROM orders
    WHERE status NOT IN ('PAID','REJECTED','CANCELLED') ORDER BY updated_at LIMIT 100`)).rows);
  console.table((await pool.query("SELECT event_id,status,attempts FROM webhook_events WHERE status IN ('REVIEW','PENDING') ORDER BY received_at LIMIT 100")).rows);
} finally { await pool.end(); }
