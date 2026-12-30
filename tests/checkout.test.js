import {jest} from "@jest/globals";
import {createHmac,randomUUID} from "node:crypto";
import {readFileSync} from "node:fs";
import request from "supertest";
import pool from "../src/db.js";
import {syncCatalogue} from "../scripts/sync-catalogue.js";

Object.assign(process.env,{RAZORPAY_KEY_ID:"rzp_test_local",RAZORPAY_KEY_SECRET:"local-api-secret",
 RAZORPAY_WEBHOOK_SECRET:"local-hook-secret",STOCKFLOW_BASE_URL:"http://stockflow:3000",
 STOCKFLOW_CHECKOUT_TOKEN:"local-test-token".repeat(3),WAREHOUSE_ID:"1"});
const {default:app}=await import("../src/app.js");
const {gateway}=await import("../src/razorpay.js");
const sign=(value,secret)=>createHmac("sha256",secret).update(value).digest("hex");
afterAll(async()=>{jest.restoreAllMocks();await pool.end();});

test("checkout replay, callback verification and duplicate signed capture",async()=>{
  const [p]=JSON.parse(readFileSync(new URL("../data/products.json",import.meta.url)));
  await syncCatalogue([p]);
  const agent=request.agent(app);
  const email=randomUUID()+"@example.com",password="Demo password 123";
  let token=(await agent.get("/api/v1/auth/csrf")).body.csrfToken;
  const write=(method,path,body)=>agent[method]("/api/v1/"+path).set("Origin",process.env.APP_ORIGIN).set("X-CSRF-Token",token).send(body);
  await write("post","auth/register",{email,password,name:"Shopper"}).expect(201);
  await write("post","auth/login",{email,password}).expect(200);
  token=(await agent.get("/api/v1/auth/csrf")).body.csrfToken;
  jest.spyOn(global,"fetch").mockResolvedValueOnce(Response.json({sku:p.sku,warehouseId:"1",quantity:10,updatedAt:null}));
  const cart=await write("put","cart/"+p.sku,{quantity:1}).expect(200);
  global.fetch.mockRestore();
  const price=(p.price_paise/100).toFixed(2);
  const stock=jest.spyOn(global,"fetch").mockRejectedValueOnce(Error("Lost response")).mockImplementation(async(url,options)=>{
    const body=JSON.parse(options.body);
    return Response.json({...body,id:"42",status:"CONFIRMED",totalAmount:price,items:[{sku:p.sku,quantity:1,unitPrice:price}]});
  });
  const rid="order_"+randomUUID().replaceAll("-","");
  const pid="pay_"+randomUUID().replaceAll("-","");
  const create=jest.spyOn(gateway,"create").mockImplementation(async options=>({...options,id:rid}));
  const buy=(key)=>write("post","checkout",{revision:cart.body.revision,address:"12 Test Street"}).set("Idempotency-Key",key);
  await buy("demo").expect(403);
  await pool.query("UPDATE users SET email_verified_at=now() WHERE email=$1",[email]);
  const order=(await buy("demo").expect(200)).body;
  expect(order.payment.order_id).toBe(rid);
  const restored=(await agent.get("/api/v1/cart").expect(200)).body;
  expect(restored.checkoutAddress).toBe("12 Test Street");
  expect((await buy(restored.checkoutKey).expect(200)).body.orderId).toBe(order.orderId);
  const resume=await agent.get("/api/v1/orders/"+order.orderId+"/payment").expect(200);
  expect(resume.body.payment).toEqual(order.payment);
  expect(stock.mock.calls[0][1].body).toBe(stock.mock.calls[1][1].body);
  expect(stock.mock.calls[0][1].headers["Idempotency-Key"]).toBe(stock.mock.calls[1][1].headers["Idempotency-Key"]);
  await buy("other").expect(409);
  jest.spyOn(gateway,"order").mockResolvedValue({id:rid,amount:p.price_paise,currency:"INR",status:"paid",amount_paid:p.price_paise});
  jest.spyOn(gateway,"payment").mockResolvedValue({id:pid,order_id:rid,amount:p.price_paise,currency:"INR",status:"captured",captured:true});
  const callback={orderId:order.orderId,razorpay_order_id:rid,razorpay_payment_id:pid,razorpay_signature:"0".repeat(64)};
  await write("post","payments/verify",callback).expect(400);
  callback.razorpay_signature=sign(rid+"|"+pid,process.env.RAZORPAY_KEY_SECRET);
  // Simulate a restart after capture, before the browser delivers its callback.
  const {recoverDue}=await import("../src/recovery.js");
  jest.spyOn(gateway,"payments").mockResolvedValue({items:[{id:pid}]});
  await pool.query("UPDATE orders SET next_retry_at=now() WHERE id=$1",[order.orderId]);
  await recoverDue();
  expect((await agent.get("/api/v1/orders/"+order.orderId)).body.status).toBe("PAID");
  await write("post","orders/"+order.orderId+"/cancel",{}).expect(409);
  expect((await write("post","payments/verify",callback).expect(200)).body.status).toBe("PAID");
  const raw=JSON.stringify({event:"payment.captured",payload:{payment:{entity:{id:pid,order_id:rid}}}},null,2);
  const eventId=randomUUID();
  const hook=sig=>request(app).post("/api/v1/webhooks/razorpay").set("Content-Type","application/json")
    .set("X-Razorpay-Signature",sig).set("x-razorpay-event-id",eventId).send(raw);
  await hook("0".repeat(64)).expect(400);
  expect((await pool.query("SELECT id FROM orders WHERE id=$1 AND status='PAID'",[order.orderId])).rowCount).toBe(1);
  expect((await pool.query("SELECT event_id FROM webhook_events WHERE event_id=$1",[eventId])).rowCount).toBe(0);
  for(let i=0;i<2;i++)await hook(sign(raw,process.env.RAZORPAY_WEBHOOK_SECRET)).expect(204);
  expect((await buy("demo")).body.status).toBe("PAID");
  await recoverDue();
  expect(create).toHaveBeenCalledTimes(1);
  expect((await agent.get("/api/v1/cart")).body.items).toHaveLength(0);
  expect((await pool.query("SELECT id FROM payments WHERE order_id=$1",[order.orderId])).rowCount).toBe(1);
  expect((await pool.query("SELECT status FROM webhook_events WHERE event_id=$1",[eventId])).rows[0].status).toBe("PROCESSED");

  const detail=await agent.get("/api/v1/orders/"+order.orderId).expect(200);
  expect(detail.body.items[0].product_name).toBe(p.name);
  expect((await agent.get("/api/v1/orders")).body.items[0].id).toBe(order.orderId);
  const owner=(await pool.query("SELECT user_id FROM orders WHERE id=$1",[order.orderId])).rows[0].user_id;
  const customer=(await pool.query("INSERT INTO users(name,email,password_hash) VALUES('Other',$1,'test') RETURNING id",[randomUUID()+"@example.com"])).rows[0].id;
  const insert=async(user,key)=> (await pool.query(`INSERT INTO orders(user_id,cart_revision,idempotency_key,external_order_id,stockflow_key,stockflow_order_id,stockflow_payload,total_paise,status)
    VALUES($1,90,$2::text,$2::text,$2::text,$2::text,'{}',100,'STOCK_CONFIRMED') RETURNING id`,[user,key])).rows[0].id;
  const foreign=await insert(customer,randomUUID());
  await agent.get("/api/v1/orders/"+foreign).expect(404);
  await write("post","orders/"+foreign+"/cancel",{}).expect(404);
  await pool.query("UPDATE orders SET status='REJECTED' WHERE id=$1",[foreign]);
  const stockId=randomUUID();
  const cancellable=await insert(owner,stockId);
  await write("post","orders/"+cancellable+"/cancel",{}).expect(202);
  stock.mockReset().mockRejectedValueOnce(Error("Response lost")).mockResolvedValueOnce(Response.json({id:stockId,status:"CANCELLED"}));
  await recoverDue();
  expect((await agent.get("/api/v1/orders/"+cancellable)).body.status).toBe("CANCEL_PENDING");
  await pool.query("UPDATE orders SET next_retry_at=now() WHERE id=$1",[cancellable]);
  await recoverDue();
  expect(stock.mock.calls[0][0].href).toBe(stock.mock.calls[1][0].href);
  await write("post","orders/"+cancellable+"/cancel",{}).expect(200);
  expect((await agent.get("/api/v1/orders/"+cancellable)).body.status).toBe("CANCELLED");
  const lateId="order_"+randomUUID().replaceAll("-","");
  const latePayment="pay_"+randomUUID().replaceAll("-","");
  await pool.query("UPDATE orders SET razorpay_order_id=$2 WHERE id=$1",[cancellable,lateId]);
  gateway.order.mockResolvedValue({id:lateId,amount:100,currency:"INR",status:"paid",amount_paid:100});
  gateway.payment.mockResolvedValue({id:latePayment,order_id:lateId,amount:100,currency:"INR",status:"captured",captured:true});
  const late=JSON.stringify({event:"payment.captured",payload:{payment:{entity:{id:latePayment,order_id:lateId}}}});
  await request(app).post("/api/v1/webhooks/razorpay").set("Content-Type","application/json")
    .set("x-razorpay-event-id",randomUUID()).set("X-Razorpay-Signature",sign(late,process.env.RAZORPAY_WEBHOOK_SECRET)).send(late).expect(204);
  expect((await agent.get("/api/v1/orders/"+cancellable)).body.status).toBe("REVIEW");
});
