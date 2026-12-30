import { z } from "zod";
import pool from "../db.js";
import { gateway,requireGateway } from "../razorpay.js";
import { transaction,orderError } from "./db.js";

import {randomUUID} from "node:crypto";

async function clearPaidCart(db,current){
  const cleared=await db.query("UPDATE users SET cart_revision=cart_revision+1 WHERE id=$1 AND cart_revision=$2 RETURNING id",[current.user_id,current.cart_revision]);
  if(cleared.rowCount)await db.query("DELETE FROM cart_items WHERE user_id=$1",[current.user_id]);
}

export async function mockPayment(req,res){
  const {orderId,outcome}=z.strictObject({
    orderId:z.string().regex(/^[1-9]\d{0,17}$/),
    outcome:z.enum(["success","failure"])
  }).parse(req.body);
  const status=await transaction(async db=>{
    // Lock in checkout order so retries and cancellation cannot race a successful payment.
    await db.query("SELECT id FROM users WHERE id=$1 FOR UPDATE",[req.user.id]);
    const {rows:[order]}=await db.query(
      "SELECT *,payment_expires_at<=now() AS expired FROM orders WHERE id=$1 AND user_id=$2 AND payment_mode='mock' FOR UPDATE",[orderId,req.user.id]);
    if(!order)throw orderError(404,"ORDER_NOT_FOUND","Order unavailable.");
    if(order.status==="PAID")return "PAID";
    if(order.expired || order.status!=="PAYMENT_PENDING" || !order.stockflow_order_id || order.cancel_requested_at)
      throw orderError(409,"NOT_PAYABLE","This order cannot be paid.");
    const success=outcome==="success";
    await db.query("INSERT INTO payments(order_id,razorpay_payment_id,status,amount_paise,currency) VALUES($1,$2,$3,$4,'INR')",
      [orderId,"mock_"+randomUUID(),success?"captured":"failed",order.total_paise]);
    if(!success)return "PAYMENT_PENDING";
    await clearPaidCart(db,order);
    await db.query("UPDATE orders SET status='PAID',updated_at=now() WHERE id=$1",[orderId]);
    return "PAID";
  });
  res.json({orderId,status});
}

export async function settle(order,paymentId,eventId=null){
  const [remote,payment]=await Promise.all([gateway.order(order.razorpay_order_id),gateway.payment(paymentId)]);
  return transaction(async db=>{
    await db.query("SELECT id FROM users WHERE id=$1 FOR UPDATE",[order.user_id]);
    const {rows:[current]}=await db.query("SELECT * FROM orders WHERE id=$1 FOR UPDATE",[order.id]);
    const amount=Number(current.total_paise);
    const matches=remote.id===current.razorpay_order_id && payment.id===paymentId &&
      payment.order_id===remote.id && remote.amount===amount && payment.amount===amount &&
      remote.currency==="INR" && payment.currency==="INR";
    let status=current.status;
    if(!matches){
      if(status!=="PAID")status="REVIEW";
    }else{
      await db.query(`INSERT INTO payments(order_id,razorpay_payment_id,status,amount_paise,currency)
        VALUES($1,$2,$3,$4,'INR') ON CONFLICT(razorpay_payment_id) DO UPDATE SET status=EXCLUDED.status,updated_at=now()
        WHERE payments.order_id=EXCLUDED.order_id AND payments.status<>'captured'`,[order.id,payment.id,payment.status,amount]);
      if(payment.status==="captured" && payment.captured===true){
        if(status==="PAYMENT_PENDING" && remote.status==="paid" && remote.amount_paid===amount){
          status="PAID";
          await clearPaidCart(db,current);
        }else if(status!=="PAID" && status!=="PAYMENT_PENDING")status="REVIEW";
      }
    }
    await db.query("UPDATE orders SET status=$2,updated_at=now() WHERE id=$1",[order.id,status]);
    if(eventId)await db.query("UPDATE webhook_events SET status=$2,processed_at=now() WHERE event_id=$1",[eventId,matches?"PROCESSED":"REVIEW"]);
    return status;
  });
}

const paymentId=z.string().regex(/^pay_[a-zA-Z0-9]+$/);
export async function verify(req,res){
  requireGateway();
  const data=z.strictObject({orderId:z.string().regex(/^\d{1,18}$/),razorpay_order_id:z.string(),razorpay_payment_id:paymentId,
    razorpay_signature:z.string().regex(/^[a-f0-9]{64}$/)}).parse(req.body);
  const {rows:[order]}=await pool.query("SELECT * FROM orders WHERE id=$1 AND user_id=$2",[data.orderId,req.user.id]);
  if(!order)throw orderError(404,"ORDER_NOT_FOUND","Order unavailable.");
  if(!order.razorpay_order_id || data.razorpay_order_id!==order.razorpay_order_id ||
    !gateway.callback(order.razorpay_order_id,data.razorpay_payment_id,data.razorpay_signature))
    throw orderError(400,"INVALID_SIGNATURE","Payment verification failed.");
  res.json({orderId:order.id,status:await settle(order,data.razorpay_payment_id)});
}

export async function webhook(req,res){
  requireGateway();
  if(!Buffer.isBuffer(req.body) || !gateway.webhook(req.body,req.get("X-Razorpay-Signature")))
    throw orderError(400,"INVALID_SIGNATURE","Invalid webhook signature.");
  const id=z.string().min(1).max(200).parse(req.get("x-razorpay-event-id"));
  let event;
  try{event=JSON.parse(req.body);}catch{throw orderError(400,"INVALID_EVENT","Invalid event.");}
  const type=z.string().min(1).parse(event?.event);
  if(!["payment.captured","payment.failed","payment.authorized","order.paid"].includes(type))return res.sendStatus(204);
  const entity=event.payload?.payment?.entity;
  const pid=paymentId.parse(entity?.id);
  const rid=z.string().regex(/^order_[A-Za-z0-9]+$/).parse(entity.order_id);
  const work=await transaction(async db=>{
    const {rows:[order]}=await db.query("SELECT * FROM orders WHERE razorpay_order_id=$1 FOR UPDATE",[rid]);
    const inserted=await db.query(`INSERT INTO webhook_events(event_id,event_type,order_id,razorpay_order_id,razorpay_payment_id,status)
      VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING event_id`,[id,type,order?.id,rid,pid,order?"PENDING":"REVIEW"]);
    if(!order)return null;
    if(!inserted.rowCount){
      const {rows:[saved]}=await db.query("SELECT * FROM webhook_events WHERE event_id=$1",[id]);
      if(saved.status!=="PENDING" || saved.razorpay_payment_id!==pid || saved.order_id!==order.id)return null;
    }
    await db.query("UPDATE orders SET next_retry_at=now() WHERE id=$1",[order.id]);
    return order;
  });
  if(work)await settle(work,pid,id);
  res.sendStatus(204);
}
