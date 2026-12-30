import request from "supertest";
import { jest } from "@jest/globals";
import { randomUUID } from "node:crypto";
import app from "../src/app.js";
import pool from "../src/db.js";

const auth = "/api/v1/auth";
const origin = process.env.APP_ORIGIN;

async function getToken(agent) {
  const response = await agent.get(auth + "/csrf").expect(200);
  expect(response.headers["cache-control"]).toBe("no-store");
  expect(response.body.csrfToken).toBeTruthy();
  return response.body.csrfToken;
}

function post(agent, path, token, body = {}) {
  return agent.post(auth + path)
    .set("Origin", origin)
    .set("X-CSRF-Token", token)
    .send(body);
}

afterAll(async () => {
  await pool.end();
});

test("email code expires, limits guesses, rotates and works once", async () => {
  const agent = request.agent(app);
  const email = randomUUID()+"@example.com";
  const password = "Example password 123";
  let token = await getToken(agent);
  process.env.BREVO_API_KEY = "test";
  process.env.BREVO_SENDER_EMAIL = "shop@example.com";
  const mail = jest.spyOn(global,"fetch").mockResolvedValue({ok:true});
  try {
    await post(agent,"/register",token,{email,password,name:"Demo"}).expect(201);
    await post(agent,"/login",token,{email,password}).expect(200);
    token = await getToken(agent);
    const code = () => JSON.parse(mail.mock.calls.at(-1)[1].body).textContent.match(/\d{6}/)[0];
    const verify = value => post(agent,"/verify-email",token,{code:value});
    const resend = async () => {
      await pool.query("UPDATE users SET otp_sent_at=now()-interval '2 minutes' WHERE email=$1",[email]);
      await post(agent,"/resend-otp",token).expect(200);
    };
    await post(agent,"/resend-otp",token).expect(429);
    await pool.query("UPDATE users SET otp_expires_at=now() WHERE email=$1",[email]);
    await verify(code()).expect(400);
    await resend();
    for(let i=0;i<5;i++) await verify("000000").expect(400);
    await verify(code()).expect(400);
    await resend();
    await verify(code()).expect(200);
    await verify(code()).expect(400);
    expect((await agent.get(auth+"/me")).body.user.email_verified).toBe(true);
    const profile = {name:"Updated name",address:"12 Example Road"};
    await post(agent,"/profile",token,{...profile,name:" "}).expect(400);
    await post(agent,"/profile",token,profile).expect(200);
    await post(agent,"/profile",token,{...profile,email:"other@example.com"}).expect(400);
    expect((await agent.get(auth+"/me")).body.user).toMatchObject({...profile,email});
  } finally {
    mail.mockRestore();
    process.env.BREVO_API_KEY = "";
  }
});

test("Helmet protects responses and anonymous access is denied", async () => {
  const response = await request(app).get(auth + "/me").expect(401);
  expect(response.headers["x-content-type-options"]).toBe("nosniff");
  expect(response.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(response.headers["x-powered-by"]).toBeUndefined();
  expect(response.body.error.requestId).toBe(response.headers["x-request-id"]);
});

test("registration rejects missing or foreign origins and bad CSRF tokens", async () => {
  const agent = request.agent(app);
  const token = await getToken(agent);
  const otherToken = await getToken(request.agent(app));
  const path = auth + "/register";
  const body = { name: "Sam", email: randomUUID() + "@example.com", password: "Demo password 123" };

  await agent.post(path).set("X-CSRF-Token", token).send(body).expect(403);
  const foreign = await agent.post(path).set("Origin", "https://other.example")
    .set("X-CSRF-Token", token).send(body).expect(403);
  expect(foreign.body.error.code).toBe("INVALID_ORIGIN");
  await agent.post(path).set("Origin", origin).send(body).expect(403);
  const wrong = await post(agent, "/register", otherToken, body).expect(403);
  expect(wrong.body.error.code).toBe("INVALID_CSRF");
  const users = await pool.query("SELECT id FROM users WHERE email = $1", [body.email]);
  expect(users.rowCount).toBe(0);
});

test("register, login, refresh CSRF token and logout", async () => {
  const agent = request.agent(app);
  const token = await getToken(agent);
  const email = randomUUID() + "@example.com";
  const password = "Demo password 123";
  const account = { name: "Sam", email, password };
  await post(agent, "/register", token, { ...account, password: "short" }).expect(400);
  const registered = await post(agent, "/register", token, account).expect(201);
  const user = registered.body.user;
  expect(user).toEqual({ id: expect.any(String), name: "Sam", email });
  await post(agent, "/register", token, { ...account, email: email.toUpperCase() }).expect(409);
  const users = await pool.query("SELECT password_hash FROM users WHERE email = $1", [email]);
  expect(users.rowCount).toBe(1);
  expect(users.rows[0].password_hash).toMatch(/^\$argon2id\$/);

  await post(agent, "/login", token, { email, password: "wrong" }).expect(401);
  const login = await post(agent, "/login", token, { email, password }).expect(200);
  const cookie = login.headers["set-cookie"][0];
  expect(cookie).toContain("HttpOnly");
  expect(cookie).toContain("SameSite=Lax");
  await post(agent, "/logout", token).expect(403);
  await agent.get(auth + "/me").expect(200, { user: {...user,address:"",email_verified:false} });
  const freshToken = await getToken(agent);
  expect(freshToken).not.toBe(token);
  await post(agent, "/logout", freshToken).expect(204);
  await request(app).get(auth + "/me").set("Cookie", cookie.split(";")[0]).expect(401);
  const sessions = await pool.query("SELECT sid FROM sessions WHERE sess->>'userId' = $1", [user.id]);
  expect(sessions.rowCount).toBe(0);
});

test("reset codes expire, are single use and revoke existing sessions", async () => {
  const agent = request.agent(app);
  const email = randomUUID()+"@example.com";
  const password = "Original password 123";
  const token = await getToken(agent);
  await post(agent,"/register",token,{name:"Demo",email,password}).expect(201);
  await post(agent,"/login",token,{email,password}).expect(200);
  const guest = request.agent(app);
  const csrf = await getToken(guest);
  process.env.BREVO_API_KEY = "test";
  process.env.BREVO_SENDER_EMAIL = "shop@example.com";
  const mail = jest.spyOn(global,"fetch").mockResolvedValue({ok:true});
  const forgot = address => post(guest,"/forgot-password",csrf,{email:address}).expect(202);
  const next = "Replacement password 123";
  const reset = code => post(guest,"/reset-password",csrf,{email,code,password:next});
  const code = () => JSON.parse(mail.mock.calls.at(-1)[1].body).textContent.match(/\d{6}/)[0];
  const expire = () => pool.query("UPDATE users SET reset_sent_at=now()-interval '11 minutes' WHERE email=$1",[email]);
  try {
    const unknown = await forgot(randomUUID()+"@example.com");
    expect((await forgot(email)).body).toEqual(unknown.body);
    await forgot(email);
    expect(mail).toHaveBeenCalledTimes(1);
    await expire();
    await reset(code()).expect(400);
    await forgot(email);
    for(let i=0;i<5;i++) await reset("000000").expect(400);
    await reset(code()).expect(400);
    await expire();
    await forgot(email);
    const valid = code();
    await reset(valid).expect(200);
    expect(JSON.parse(mail.mock.calls.at(-1)[1].body).subject).toContain("password changed");
    await reset(valid).expect(400);
    await agent.get(auth+"/me").expect(401);
    await post(guest,"/login",csrf,{email,password}).expect(401);
    await post(guest,"/login",csrf,{email,password:next}).expect(200);
  } finally {
    mail.mockRestore();
    process.env.BREVO_API_KEY = "";
  }
});

test("login throttling returns a retry time and request ID", async () => {
  const agent = request.agent(app);
  const token = await getToken(agent);
  for (let i = 0; i < 10; i++) {
    const response = await post(agent, "/login", token);
    if (response.status === 429) break;
    expect(response.status).toBe(400);
  }
  const blocked = await post(agent, "/login", token).expect(429);
  expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
  expect(blocked.body.error.code).toBe("RATE_LIMITED");
  expect(blocked.body.error.requestId).toBe(blocked.headers["x-request-id"]);
});
