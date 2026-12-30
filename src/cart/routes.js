import { Router } from "express";
import { z } from "zod";
import { getInventory } from "../stockflow.js";
import pool from "../db.js";
import requireAuth from "../middleware/requireAuth.js";

export const cart=Router();
cart.use(requireAuth,(req,res,next)=>{res.set("Cache-Control","no-store");next();});
async function readCart(db,userId) {
  const {rows}=await db.query(`SELECT u.cart_revision,o.idempotency_key,o.delivery_address,c.sku,c.quantity,p.name,p.price_paise,p.image_url
    FROM users u LEFT JOIN orders o ON o.user_id=u.id AND o.cart_revision=u.cart_revision
    LEFT JOIN cart_items c ON c.user_id=u.id LEFT JOIN products p ON p.sku=c.sku
    WHERE u.id=$1 ORDER BY c.sku`,[userId]);
  const items=rows.filter(row=>row.sku).map(({cart_revision,idempotency_key,delivery_address,...item})=>item);
  const {cart_revision:revision,idempotency_key,delivery_address}=rows[0];
  // One checkout per customer and revision, even after a tab closes or a response is lost.
  const checkoutKey=idempotency_key ?? "cart-"+userId+"-"+revision;
  return {revision,checkoutKey,checkoutAddress:delivery_address,items,subtotal_paise:items.reduce((sum,i)=>sum+Number(i.price_paise)*i.quantity,0)};
}
cart.get("/",async(req,res)=>res.json(await readCart(pool,req.user.id)));
async function edit(req,res) {
  const removing=req.method==="DELETE";
  const requested=removing ? 0 : z.strictObject({quantity:z.int().min(1).max(10)}).parse(req.body).quantity;
  const id=req.user.id;
  const sku=req.params.sku;
  // Check StockFlow before taking a database lock. Checkout confirms stock again.
  let available;
  if (!removing) {
    const product=await pool.query("SELECT sku FROM products WHERE sku=$1",[sku]);
    if (!product.rowCount) return res.status(404).json({error:{code:"PRODUCT_NOT_FOUND",message:"Product unavailable.",requestId:req.id}});
    try {
      available=(await getInventory(sku)).quantity;
    } catch {
      return res.status(503).json({error:{code:"STOCK_UNAVAILABLE",message:"Could not check stock. Try again.",requestId:req.id}});
    }
  }
  const client=await pool.connect();
  try {
    await client.query("BEGIN");
    // All edits for one customer take the same lock before checking the cart limit.
    await client.query("SELECT id FROM users WHERE id=$1 FOR UPDATE",[id]);
    const before=await readCart(client,id);
    const current=before.items.find(i=>i.sku===sku);
    const quantity=req.method==="POST" ? (current?.quantity ?? 0)+requested : requested;
    if (!removing && !current && before.items.length>=10) {
      await client.query("ROLLBACK");
      return res.status(409).json({error:{code:"CART_FULL",message:"Cart holds up to 10 products.",requestId:req.id}});
    }
    if (!removing && quantity>Math.min(10,available)) {
      await client.query("ROLLBACK");
      const message=available ? "You can have up to "+Math.min(10,available)+" of this product in your cart." : "This product is out of stock.";
      return res.status(409).json({error:{code:"QUANTITY_LIMIT",message,requestId:req.id}});
    }
    if ((current?.quantity ?? 0)!==quantity) {
      if (removing) await client.query("DELETE FROM cart_items WHERE user_id=$1 AND sku=$2",[id,sku]);
      else await client.query(`INSERT INTO cart_items(user_id,sku,quantity) VALUES($1,$2,$3)
        ON CONFLICT(user_id,sku) DO UPDATE SET quantity=EXCLUDED.quantity,updated_at=now()`,[id,sku,quantity]);
      await client.query("UPDATE users SET cart_revision=cart_revision+1 WHERE id=$1",[id]);
    }
    const result=await readCart(client,id);
    await client.query("COMMIT");
    res.json(result);
  } catch(error){await client.query("ROLLBACK");throw error;}
  finally {client.release();}
}
cart.post("/:sku",edit);
cart.put("/:sku",edit);
cart.delete("/:sku",edit);
