import { Router } from "express";
import { z } from "zod";
import pool from "../db.js";
import { getInventory } from "../stockflow.js";

export const products = Router();
const price = z.string().regex(/^\d{1,12}$/).optional();
const filters = z.strictObject({
  category:z.enum(["smartphone","laptop","audio"]).optional(), brand:z.string().min(1).max(100).optional(),
  minPrice:price, maxPrice:price, sort:z.enum(["asc","desc"]).default("asc"),
  cursor:z.string().regex(/^\d{1,12}:[A-Z0-9_-]{1,64}$/).optional()
});

products.get("/", async (req,res) => {
  const f = filters.parse(req.query);
  if (Number(f.minPrice)>Number(f.maxPrice)) throw new Error("INVALID_FILTER");
  const [amount,sku] = f.cursor?.split(":") ?? [];
  const ascending = f.sort === "asc";
  const result = await pool.query(`SELECT * FROM products WHERE
    ($1::text IS NULL OR category=$1) AND ($2::text IS NULL OR lower(brand)=lower($2))
    AND ($3::bigint IS NULL OR price_paise >= $3) AND ($4::bigint IS NULL OR price_paise <= $4)
    AND ($5::bigint IS NULL OR price_paise ${ascending ? ">" : "<"} $5 OR (price_paise=$5 AND sku>$6))
    ORDER BY price_paise ${ascending ? "ASC" : "DESC"},sku LIMIT 13`,
    [f.category,f.brand,f.minPrice,f.maxPrice,amount,sku]);
  const items=result.rows.slice(0,12);
  const last=items.at(-1);
  res.json({items,nextCursor:result.rowCount>12 ? last.price_paise+":"+last.sku : null});
});

products.get("/:sku", async (req,res) => {
  const {rows}=await pool.query("SELECT * FROM products WHERE sku=$1",[req.params.sku]);
  if (!rows.length) return res.status(404).json({error:{code:"PRODUCT_NOT_FOUND",message:"Product unavailable.",requestId:req.id}});
  let quantity=null;
  try { quantity=(await getInventory(req.params.sku)).quantity; } catch { /* Availability is unknown until StockFlow responds. */ }
  res.json({...rows[0],quantity});
});
