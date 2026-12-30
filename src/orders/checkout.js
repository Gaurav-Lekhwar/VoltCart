import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import pool from "../db.js";
import { stockFlowRequest } from "../stockflow.js";
import { gateway,requireGateway,paymentMode } from "../razorpay.js";
import { transaction,orderError } from "./db.js";

async function reserveOrder(userId,revision,key,address) {
  return transaction(async db=>{
    const user=await db.query("SELECT cart_revision FROM users WHERE id=$1 FOR UPDATE",[userId]);
    const existing=await db.query("SELECT * FROM orders WHERE user_id=$1 AND (idempotency_key=$2 OR cart_revision=$3)",[userId,key,revision]);
    if(existing.rowCount){
      const order=existing.rows[0];
      if(order.idempotency_key===key && order.cart_revision===revision){
        if(address!==undefined && order.delivery_address!==address)
          throw orderError(409,"ADDRESS_CHANGED","Checkout already started. Resume or cancel it in Orders before changing the address.");
        return order;
      }
      throw orderError(409,"CHECKOUT_CONFLICT","This checkout key or cart revision has already been used.");
    }
    if(!address)throw orderError(400,"ADDRESS_REQUIRED","Enter a delivery address.");
    if(user.rows[0].cart_revision!==revision)throw orderError(409,"STALE_CART","Refresh the cart before checkout.");
    const {rows}=await db.query(`SELECT c.sku,c.quantity,p.name,p.price_paise FROM cart_items c
      JOIN products p USING(sku) WHERE c.user_id=$1 ORDER BY c.sku`,[userId]);
    if(!rows.length)throw orderError(409,"EMPTY_CART","Your cart is empty.");
    const total=rows.reduce((sum,p)=>sum+p.quantity*Number(p.price_paise),0);
    if(!Number.isSafeInteger(total))throw orderError(400,"INVALID_TOTAL","Invalid order total.");
    const externalId="vc-"+randomUUID();
    const payload=JSON.stringify({externalOrderId:externalId,customerRef:String(userId),warehouseId:process.env.WAREHOUSE_ID,
      items:rows.map(({sku,quantity})=>({sku,quantity}))});
    const result=await db.query(`INSERT INTO orders(user_id,cart_revision,idempotency_key,external_order_id,stockflow_key,stockflow_payload,total_paise,razorpay_receipt,payment_mode,delivery_address)
      VALUES($1,$2,$3,$4::text,$4::text,$5,$6,$4::text,$7,$8) RETURNING *`,[userId,revision,key,externalId,payload,total,paymentMode,address]);
    const order=result.rows[0];
    for(const p of rows)await db.query("INSERT INTO order_items(order_id,sku,product_name,quantity,unit_price_paise) VALUES($1,$2,$3,$4,$5)",[order.id,p.sku,p.name,p.quantity,p.price_paise]);
    return order;
  });
}

function paise(value) {
  return typeof value==="string" && /^\d+\.\d{2}$/.test(value)?Number(value.replace(".","")):NaN;
}

export async function confirmStock(order) {
  const claim=randomUUID();
  const claimed=await pool.query(`UPDATE orders SET claim_token=$2,claim_until=now()+interval '30 seconds'
    WHERE id=$1 AND status='STOCK_PENDING' AND (claim_until IS NULL OR claim_until<now()) RETURNING id`,[order.id,claim]);
  if(!claimed.rowCount)return;
  let stock,status="STOCK_PENDING",reason=null;
  for(let attempt=0;attempt<3;attempt++){
    try {
      stock=await stockFlowRequest("orders",{rawBody:order.stockflow_payload,key:order.stockflow_key});
      break;
    } catch(error){
      reason=error.providerCode || "STOCK_UNAVAILABLE";
      if(reason==="INSUFFICIENT_STOCK" || error.stockFlowStatus===404){status="REJECTED";break;}
      if(error.stockFlowStatus===409){status="REVIEW";break;}
      if(attempt<2)await delay(100*2**attempt);
    }
  }
  if(stock){
    const payload=JSON.parse(order.stockflow_payload);
    const {rows}=await pool.query("SELECT * FROM order_items WHERE order_id=$1",[order.id]);
    const bound=stock.externalOrderId===payload.externalOrderId && stock.customerRef===payload.customerRef &&
      stock.warehouseId===payload.warehouseId && /^\d+$/.test(stock.id) && stock.status==="CONFIRMED";
    const matches=Array.isArray(stock.items) && stock.items.length===rows.length && rows.every(p=>
      stock.items.some(i=>i.sku===p.sku && i.quantity===p.quantity && paise(i.unitPrice)===Number(p.unit_price_paise)));
    status=!bound?"REVIEW":matches && paise(stock.totalAmount)===Number(order.total_paise)?"STOCK_CONFIRMED":"CANCEL_PENDING";
    if(status==="CANCEL_PENDING"){
      reason="QUOTE_CHANGED";
    }
  }
  await transaction(async db=>{
    const updated=await db.query(`UPDATE orders SET status=$3,stockflow_order_id=$4,last_error=$5,claim_token=NULL,claim_until=NULL,
      next_retry_at=now()+interval '2 minutes',updated_at=now() WHERE id=$1 AND claim_token=$2 RETURNING id`,
      [order.id,claim,status,stock?.id,reason]);
    if(updated.rowCount && ["REJECTED","CANCELLED"].includes(status))
      await db.query("UPDATE users SET cart_revision=cart_revision+1 WHERE id=$1 AND cart_revision=$2",[order.user_id,order.cart_revision]);
  });
}

export async function createGatewayOrder(order){
  if(order.payment_mode==="mock"){
    await pool.query("UPDATE orders SET status='PAYMENT_PENDING',next_retry_at=payment_expires_at WHERE id=$1 AND status='STOCK_CONFIRMED' AND cancel_requested_at IS NULL AND payment_expires_at>now()",[order.id]);
    return;
  }
  requireGateway();
  const claimed=await pool.query(`UPDATE orders SET gateway_started_at=now() WHERE id=$1 AND status='STOCK_CONFIRMED'
    AND gateway_started_at IS NULL AND cancel_requested_at IS NULL AND payment_expires_at>now() RETURNING id`,[order.id]);
  if(!claimed.rowCount)return;
  const options={amount:Number(order.total_paise),currency:"INR",receipt:order.razorpay_receipt};
  try{
    const result=await gateway.create(options);
    if(!result.id || result.receipt!==options.receipt || result.amount!==options.amount || result.currency!=="INR")throw Error();
    await pool.query("UPDATE orders SET razorpay_order_id=$2,status='PAYMENT_PENDING' WHERE id=$1 AND status='STOCK_CONFIRMED'",[order.id,result.id]);
  }catch{
    await pool.query("UPDATE orders SET status='REVIEW',last_error='GATEWAY_CREATE_UNCERTAIN' WHERE id=$1 AND status='STOCK_CONFIRMED'",[order.id]);
  }
}

export async function checkout(req,res){
  if(paymentMode==="razorpay")requireGateway();
  const {revision,address}=z.strictObject({revision:z.int().nonnegative(),
    address:z.string().trim().min(1).max(500).regex(/^[^\x00]+$/).optional()}).parse(req.body);
  const key=z.string().trim().min(1).max(128).parse(req.get("Idempotency-Key"));
  const initial=await reserveOrder(req.user.id,revision,key,address ?? (req.user.address || undefined));
  if(initial.status==="STOCK_PENDING")await confirmStock(initial);
  await createGatewayOrder(initial);
  const {rows:[order]}=await pool.query("SELECT *,payment_expires_at<=now() AS expired FROM orders WHERE id=$1",[initial.id]);
  const result={orderId:order.id,status:order.status};
  if(order.status==="PAYMENT_PENDING")result.payment=paymentOptions(order);
  res.status(["STOCK_PENDING","STOCK_CONFIRMED","CANCEL_PENDING"].includes(order.status)?202:200).json(result);
}

export function paymentOptions(order){
  if(order.status!=="PAYMENT_PENDING" || order.expired || order.payment_mode!==paymentMode)
    throw orderError(409,"NOT_PAYABLE","Payment is unavailable. Check Orders for updates.");
  const options={amount:Number(order.total_paise),currency:"INR"};
  if(paymentMode==="mock")return {...options,mode:"mock"};
  requireGateway();
  if(!order.razorpay_order_id)throw orderError(409,"NOT_PAYABLE","Payment is not ready.");
  return {...options,key:gateway.key,order_id:order.razorpay_order_id};
}
