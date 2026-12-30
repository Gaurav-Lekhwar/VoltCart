import pool from "./db.js";
import {transaction} from "./orders/db.js";
import {confirmStock,createGatewayOrder} from "./orders/checkout.js";
import {settle} from "./orders/payments.js";
import {gateway} from "./razorpay.js";
import {stockFlowRequest} from "./stockflow.js";

async function cancelStock(order){
  const result=await stockFlowRequest("orders/"+order.stockflow_order_id+"/cancel",{body:{}});
  if(result.id!==order.stockflow_order_id || result.status!=="CANCELLED")throw Error("Unconfirmed cancellation");
  await transaction(async db=>{
    await db.query("SELECT id FROM users WHERE id=$1 FOR UPDATE",[order.user_id]);
    const changed=await db.query("UPDATE orders SET status='CANCELLED',updated_at=now() WHERE id=$1 AND status='CANCEL_PENDING' RETURNING id",[order.id]);
    if(changed.rowCount)await db.query("UPDATE users SET cart_revision=cart_revision+1 WHERE id=$1 AND cart_revision=$2",[order.user_id,order.cart_revision]);
  });
}

async function recover(order){
  if(order.status==="STOCK_PENDING"){
    await confirmStock(order);
    const refreshed=await pool.query("SELECT * FROM orders WHERE id=$1",[order.id]);
    order=refreshed.rows[0];
    if(order.status==="STOCK_PENDING")throw Error("Stock pending");
  }
  if(order.status==="STOCK_CONFIRMED" && !order.gateway_started_at){
    const expired=await pool.query(`UPDATE orders SET status='CANCEL_PENDING',cancel_requested_at=now()
      WHERE id=$1 AND status='STOCK_CONFIRMED' AND gateway_started_at IS NULL AND payment_expires_at<=now() RETURNING *`,[order.id]);
    if(expired.rowCount)return cancelStock(expired.rows[0]);
  }
  if(order.status==="STOCK_CONFIRMED"){
    if(order.cancel_requested_at){
      const changed=await pool.query("UPDATE orders SET status='CANCEL_PENDING' WHERE id=$1 AND status='STOCK_CONFIRMED' AND gateway_started_at IS NULL RETURNING *",[order.id]);
      if(changed.rowCount)await cancelStock(changed.rows[0]);
    }else if(order.gateway_started_at){
      await pool.query("UPDATE orders SET status='REVIEW',last_error='GATEWAY_CREATE_UNCERTAIN' WHERE id=$1 AND status='STOCK_CONFIRMED' AND gateway_started_at<now()-interval '1 minute'",[order.id]);
    }else await createGatewayOrder(order);
  }else if(order.status==="CANCEL_PENDING")await cancelStock(order);
  else if(order.status==="PAYMENT_PENDING"){
    if(order.payment_mode==="mock"){
      const expired=await pool.query(`UPDATE orders SET status='CANCEL_PENDING',cancel_requested_at=now()
        WHERE id=$1 AND status='PAYMENT_PENDING' AND payment_expires_at<=now() RETURNING *`,[order.id]);
      if(expired.rowCount)await cancelStock(expired.rows[0]);
      return;
    }
    const page=await gateway.payments(order.razorpay_order_id);
    for(const payment of page.items)await settle(order,payment.id);
    // A Razorpay order can still be charged after the local payment window closes.
    await pool.query(`UPDATE orders SET status='REVIEW',last_error='PAYMENT_EXPIRED'
      WHERE id=$1 AND status='PAYMENT_PENDING' AND payment_expires_at<=now()`,[order.id]);
  }
}

let running=false;
export async function recoverDue(){
  if(running)return;
  running=true;
  try{
    const {rows}=await pool.query(`SELECT * FROM orders WHERE next_retry_at<=now()
      AND (claim_until IS NULL OR claim_until<now()) AND status IN ('STOCK_PENDING','STOCK_CONFIRMED','CANCEL_PENDING','PAYMENT_PENDING')
      ORDER BY next_retry_at,id LIMIT 10`);
    for(const order of rows){
      const claim=await pool.query("UPDATE orders SET next_retry_at=now()+interval '2 minutes' WHERE id=$1 AND status=$2 AND next_retry_at<=now() RETURNING id",[order.id,order.status]);
      if(!claim.rowCount)continue;
      try{
        await recover(order);
        await pool.query("UPDATE orders SET attempts=0 WHERE id=$1",[order.id]);
      }catch{
        await pool.query(`UPDATE orders SET attempts=attempts+1,last_error='RECOVERY_FAILED',
          next_retry_at=now()+least(30,2*(attempts+1))*interval '1 minute',
          status=CASE WHEN attempts>=5 THEN 'REVIEW' ELSE status END
          WHERE id=$1 AND status IN ('STOCK_PENDING','STOCK_CONFIRMED','CANCEL_PENDING','PAYMENT_PENDING')`,[order.id]);
      }
    }
    const events=await pool.query(`SELECT e.event_id,e.razorpay_payment_id,o.* FROM webhook_events e JOIN orders o ON o.id=e.order_id
      WHERE e.status='PENDING' AND e.next_retry_at<=now() ORDER BY e.next_retry_at,e.received_at LIMIT 10`);
    for(const event of events.rows){
      try{await settle(event,event.razorpay_payment_id,event.event_id);}
      catch{await pool.query(`UPDATE webhook_events SET attempts=attempts+1,next_retry_at=now()+least(30,2*(attempts+1))*interval '1 minute',
        status=CASE WHEN attempts>=5 THEN 'REVIEW' ELSE status END WHERE event_id=$1 AND status='PENDING'`,[event.event_id]);}
    }
  }finally{running=false;}
}
export function startRecovery(){
  const run=()=>recoverDue().catch(error=>console.error("Recovery unavailable",error.code || error.name));
  run();
  setInterval(run,120000).unref();
}
