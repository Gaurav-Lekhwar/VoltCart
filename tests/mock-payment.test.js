import {jest} from "@jest/globals";
import request from "supertest";
import {randomUUID} from "node:crypto";
import {readFileSync} from "node:fs";
import pool from "../src/db.js";
import {syncCatalogue} from "../scripts/sync-catalogue.js";

Object.assign(process.env,{PAYMENT_MODE:"mock",STOCKFLOW_BASE_URL:"http://stockflow:3000",
  STOCKFLOW_CHECKOUT_TOKEN:"test".repeat(10),WAREHOUSE_ID:"1"});
const {default:app}=await import("../src/app.js");
const {recoverDue}=await import("../src/recovery.js");
afterAll(async()=>{jest.restoreAllMocks();await pool.end();});

test("mock failure, paid replay and cancellation",async()=>{
  const [p]=JSON.parse(readFileSync(new URL("../data/products.json",import.meta.url)));
  await syncCatalogue([p]);
  const agent=request.agent(app);
  let token=(await agent.get("/api/v1/auth/csrf")).body.csrfToken;
  const write=(path,body,method="post")=>agent[method]("/api/v1/"+path)
    .set("Origin",process.env.APP_ORIGIN).set("X-CSRF-Token",token).send(body);
  const email=randomUUID()+"@example.com",password="Example password 123";
  await write("auth/register",{email,password,name:"Demo"}).expect(201);
  await write("auth/login",{email,password}).expect(200);
  token=(await agent.get("/api/v1/auth/csrf")).body.csrfToken;
  await pool.query("UPDATE users SET email_verified_at=now() WHERE email=$1",[email]);
  let stock=0;
  jest.spyOn(global,"fetch").mockImplementation(async(url,options)=>{
    if(url.pathname.endsWith("/inventory"))return Response.json({sku:p.sku,warehouseId:"1",quantity:10,updatedAt:null});
    const body=JSON.parse(options.body);
    if(String(url).endsWith("/cancel"))return Response.json({id:String(stock),status:"CANCELLED"});
    const price=(p.price_paise/100).toFixed(2);
    return Response.json({...body,id:String(++stock),status:"CONFIRMED",totalAmount:price,
      items:[{sku:p.sku,quantity:1,unitPrice:price}]});
  });
  async function checkout(){
    const cart=await write("cart/"+p.sku,{quantity:1},"put").expect(200);
    const key=cart.body.checkoutKey;
    const buy=address=>write("checkout",{revision:cart.body.revision,address}).set("Idempotency-Key",key);
    await buy("   ").expect(400);
    const result=await buy("22 Test Lane").expect(200);
    await buy("Different address").expect(409);
    const detail=await agent.get("/api/v1/orders/"+result.body.orderId).expect(200);
    expect(detail.body.delivery_address).toBe("22 Test Lane");
    expect((await agent.get("/api/v1/auth/me")).body.user.address).toBe("");
    expect(result.body.payment.mode).toBe("mock");
    return result.body.orderId;
  }
  const pay=(orderId,outcome)=>write("payments/mock",{orderId,outcome});
  const id=await checkout();
  await pay(id,"failure").expect(200);
  await Promise.all([pay(id,"success").expect(200),pay(id,"success").expect(200)]);
  expect((await agent.get("/api/v1/cart")).body.items).toHaveLength(0);
  expect((await pool.query("SELECT id FROM payments WHERE order_id=$1 AND status='captured'",[id])).rowCount).toBe(1);
  const expired=await checkout();
  await pool.query("UPDATE orders SET payment_expires_at=now(),next_retry_at=now() WHERE id=$1",[expired]);
  await pay(expired,"success").expect(409);
  await agent.get("/api/v1/orders/"+expired+"/payment").expect(409);
  await recoverDue();
  expect((await agent.get("/api/v1/orders/"+expired)).body.status).toBe("CANCELLED");
  const other=await checkout();
  await write("orders/"+other+"/cancel",{}).expect(202);
  await pay(other,"success").expect(409);
  await recoverDue();
  expect((await agent.get("/api/v1/orders/"+other)).body.status).toBe("CANCELLED");
});
