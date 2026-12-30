import pool from "../src/db.js";

export async function syncCatalogue(products) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const p of products) {
      await client.query(`INSERT INTO products
        (sku,name,brand,category,description,price_paise,specifications,image_url,alternate_image_url,last_synced_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,now())
        ON CONFLICT (sku) DO UPDATE SET name=EXCLUDED.name, brand=EXCLUDED.brand,
        category=EXCLUDED.category, description=EXCLUDED.description, price_paise=EXCLUDED.price_paise,
        specifications=EXCLUDED.specifications,image_url=EXCLUDED.image_url,
        alternate_image_url=EXCLUDED.alternate_image_url,last_synced_at=now(),updated_at=now()`,
        [p.sku,p.name,p.brand,p.category,p.description,p.price_paise,p.specifications,p.image_url,p.alternate_image_url]);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
}
