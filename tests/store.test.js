import {jest} from "@jest/globals";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import request from "supertest";
import app from "../src/app.js";
import pool from "../src/db.js";
import {syncCatalogue} from "../scripts/sync-catalogue.js";

const catalogue=JSON.parse(readFileSync(new URL("../data/products.json",import.meta.url)));
beforeAll(async()=>{await syncCatalogue(catalogue);await syncCatalogue(catalogue);});
afterAll(()=>{jest.restoreAllMocks();return pool.end();});

test("repeatable sync, filters, pagination and page assets",async()=>{
  expect((await pool.query("SELECT count(*) FROM products")).rows[0].count).toBe(String(catalogue.length));
  const seen=new Set();
  let cursor;
  do {
    const r=await request(app).get("/api/v1/products").query({category:"smartphone",sort:"desc",cursor}).expect(200);
    for(const p of r.body.items){expect(p.category).toBe("smartphone");seen.add(p.sku);}
    cursor=r.body.nextCursor;
  }while(cursor);
  expect(seen.size).toBe(catalogue.filter(p=>p.category==="smartphone").length);
  const missing=await request(app).get("/api/v1/missing").expect(404).expect("Content-Type",/json/);
  expect(missing.body.error.requestId).toBe(missing.headers["x-request-id"]);
  await request(app).get("/api/v1/products?minPrice=200&maxPrice=100").expect(400);
  await request(app).get("/api/v1/products/ABSENT").expect(404);
  for(const path of ["/","/product.html","/cart.html","/css/store.css","/js/store.js"])await request(app).get(path).expect(200);
});

async function shopper(){
  const agent=request.agent(app);
  const email=randomUUID()+"@example.com",password="Private test password";
  const auth="/api/v1/auth/";
  const token=(await agent.get(auth+"csrf")).body.csrfToken;
  for(const path of ["register","login"]){
    const body=path==="register"?{name:"Shopper",email,password}:{email,password};
    await agent.post(auth+path).set("Origin",process.env.APP_ORIGIN).set("X-CSRF-Token",token).send(body).expect(path==="login"?200:201);
  }
  const fresh=(await agent.get(auth+"csrf")).body.csrfToken;
  function write(method,sku,body){
    return agent[method]("/api/v1/cart/"+sku).set("Origin",process.env.APP_ORIGIN).set("X-CSRF-Token",fresh).send(body);
  }
  return {agent,write};
}

test("cart ownership, totals, retries and concurrent distinct-item limit",async()=>{
  await request(app).get("/api/v1/cart").expect(401);
  const inventory=jest.spyOn(global,"fetch").mockImplementation(async url=>Response.json({
    sku:url.searchParams.get("sku"),warehouseId:"1",quantity:3,updatedAt:null
  }));
  const a=await shopper(),b=await shopper();
  const sku=catalogue[0].sku;
  await a.write("put",sku,{quantity:11}).expect(400);
  await a.write("put",sku,{quantity:2}).expect(200);
  const replay=await a.write("put",sku,{quantity:2}).expect(200);
  expect(replay.body.items[0].image_url).toBe(catalogue[0].image_url);
  expect(replay.body.revision).toBe(1);
  expect(replay.body.checkoutKey).toBeTruthy();
  expect((await a.agent.get("/api/v1/cart")).body.checkoutKey).toBe(replay.body.checkoutKey);
  expect(replay.body.subtotal_paise).toBe(2*catalogue[0].price_paise);
  await a.write("put",sku,{quantity:4}).expect(409);
  const adds=await Promise.all([1,2].map(()=>b.write("post",sku,{quantity:1})));
  expect(adds.map(r=>r.body.items[0].quantity).sort()).toEqual([1,2]);
  expect(adds.find(r=>r.body.revision===1).body.checkoutKey).not.toBe(replay.body.checkoutKey);
  await b.write("post",sku,{quantity:2}).expect(409);
  inventory.mockRejectedValueOnce(Error("offline"));
  await b.write("put",sku,{quantity:1}).expect(503);
  await b.write("delete",sku).expect(200);
  expect((await b.agent.get("/api/v1/cart")).body.items).toHaveLength(0);
  for(const p of catalogue.slice(1,9))await a.write("put",p.sku,{quantity:1}).expect(200);
  const races=await Promise.all(catalogue.slice(9,11).map(p=>a.write("put",p.sku,{quantity:1})));
  expect(races.map(r=>r.status).sort()).toEqual([200,409]);
  const result=await a.write("delete",sku).expect(200);
  expect(result.body.items).toHaveLength(9);
  expect(result.body.revision).toBe(11);
});
