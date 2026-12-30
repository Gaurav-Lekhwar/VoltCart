import {Router} from "express";
import {z} from "zod";
import pool from "../db.js";
import requireAuth from "../middleware/requireAuth.js";
import {paymentOptions} from "./checkout.js";
import {paymentMode} from "../razorpay.js";
import {requireVerifiedEmail} from "../auth/verification.js";
import {orderError} from "./db.js";

export const history=Router();
history.use(requireAuth,(req,res,next)=>{res.set("Cache-Control","no-store");next();});
const fields=`id,status,total_paise,created_at,updated_at,
  payment_mode, (status='PAYMENT_PENDING' AND payment_expires_at>now()) AS payment_open,
  ((status IN ('STOCK_PENDING','STOCK_CONFIRMED') OR (payment_mode='mock' AND status='PAYMENT_PENDING')) AND gateway_started_at IS NULL AND cancel_requested_at IS NULL) AS can_cancel`;
const id=z.string().regex(/^[1-9]\d{0,17}$/);
history.get("/",async(req,res)=>{
  const {before}=z.strictObject({before:id.optional()}).parse(req.query);
  const {rows}=await pool.query(`SELECT ${fields} FROM orders WHERE user_id=$1
    AND ($2::bigint IS NULL OR id<$2) ORDER BY id DESC LIMIT 21`,[req.user.id,before]);
  const items=rows.slice(0,20).map(order=>({...order,
    can_resume:order.payment_open && order.payment_mode===paymentMode,
    mock_pending:order.payment_open && order.payment_mode==="mock"}));
  res.json({items,nextCursor:rows.length>20?items.at(-1).id:null});
});
history.get("/:id/payment",requireVerifiedEmail,async(req,res)=>{
  const {rows:[order]}=await pool.query(
    "SELECT id,status,payment_mode,total_paise,razorpay_order_id,payment_expires_at<=now() AS expired FROM orders WHERE id=$1 AND user_id=$2",
    [id.parse(req.params.id),req.user.id]);
  if(!order)throw orderError(404,"ORDER_NOT_FOUND","Order unavailable.");
  res.json({orderId:order.id,payment:paymentOptions(order)});
});
history.get("/:id",async(req,res)=>{
  const {rows:[order]}=await pool.query(`SELECT ${fields},delivery_address FROM orders WHERE id=$1 AND user_id=$2`,[id.parse(req.params.id),req.user.id]);
  if(!order)throw orderError(404,"ORDER_NOT_FOUND","Order unavailable.");
  const {rows}=await pool.query("SELECT i.sku,i.product_name,i.quantity,i.unit_price_paise,p.image_url FROM order_items i LEFT JOIN products p USING(sku) WHERE i.order_id=$1 ORDER BY i.sku",[order.id]);
  res.json({...order,items:rows});
});
history.post("/:id/cancel",async(req,res)=>{
  const args=[id.parse(req.params.id),req.user.id];
  const {rows:[updated]}=await pool.query(`UPDATE orders SET cancel_requested_at=COALESCE(cancel_requested_at,now()),
    status=CASE WHEN status IN ('STOCK_CONFIRMED','PAYMENT_PENDING') THEN 'CANCEL_PENDING' ELSE status END,
    next_retry_at=now(),updated_at=now() WHERE id=$1 AND user_id=$2 AND gateway_started_at IS NULL
    AND razorpay_order_id IS NULL AND (status IN ('STOCK_PENDING','STOCK_CONFIRMED','CANCEL_PENDING') OR (payment_mode='mock' AND status='PAYMENT_PENDING')) RETURNING status`,args);
  if(updated)return res.status(202).json(updated);
  const {rows:[order]}=await pool.query("SELECT status FROM orders WHERE id=$1 AND user_id=$2",args);
  if(!order)throw orderError(404,"ORDER_NOT_FOUND","Order unavailable.");
  if(order.status==="CANCELLED")return res.json(order);
  throw orderError(409,"CANNOT_CANCEL","Cancellation is unavailable for this order.");
});
