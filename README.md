# VoltCart

Local electronics demo built with Node.js, Express, PostgreSQL and a plain JavaScript storefront. StockFlow manages INR prices and inventory. Razorpay Test Mode processes simulated payments.

## Run locally

Copy `.env.example` to `.env` for a fresh setup. Set a random session secret of at least 32 characters, a database password, the matching database URL, and the exact browser origin (default `http://localhost:3001`). Keep existing local credentials when reusing a database volume.

```sh
docker compose up -d --build
docker compose exec web npm run migrate
```

Open [the storefront](http://localhost:3001). The account, cart and order pages use PostgreSQL sessions. Browse by category, brand or price. Use the product page to check availability and set cart quantities. Prices are illustrative.

## Hosted demo settings

Use the production Docker target. Set APP_ORIGIN to the public HTTPS origin without a trailing slash. Set TRUST_PROXY_HOPS=1 only behind one trusted proxy with no direct public access to the app. Use 0 locally. Configure DATABASE_URL for pooled TLS and DIRECT_DATABASE_URL only for trusted migrations.

Set STOCKFLOW_BASE_URL to the reachable HTTPS origin of your separate demo StockFlow service, without /api/v1. Use its checkout token and warehouse ID. For simulated purchases set PAYMENT_MODE=mock and ALLOW_PUBLIC_MOCK=true only with isolated demo inventory. Anyone with a verified account can simulate payment and deduct stock. Leave ALLOW_PUBLIC_MOCK=false for Razorpay Test Mode.

## Catalogue

Start StockFlow separately. Configure its base URL, checkout token, warehouse and category IDs in VoltCart. Get the IDs from the StockFlow seed output. Docker Desktop uses `host.docker.internal:3000` to reach the local StockFlow API.

Provide a licensed front.webp for each SKU. In `data/products.json`, alternate_image_url can reuse image_url or point to a separate alternate.webp. Keep an image's original source and licence with its credits. The seed checks presence and size. Review model identity, format and rights before seeding.

```sh
docker compose exec web npm run validate:products -- --require-images
docker compose run --rm -e STOCKFLOW_OPS_TOKEN web npm run seed
```

Supply the operations token in the invoking shell for that command. Stable opening receipts allow a rerun after interruption. Confirmed StockFlow prices and local descriptions are synchronized into VoltCart.

## Test payments and orders

Set `RAZORPAY_KEY_ID` to a test key and provide `RAZORPAY_KEY_SECRET` and a distinct `RAZORPAY_WEBHOOK_SECRET`. Recreate the web container after changing configuration. Configure an HTTPS endpoint reachable by Razorpay at `/api/v1/webhooks/razorpay` for payment.authorized, payment.captured, payment.failed and order.paid. Enable automatic capture in the test dashboard. For a live sandbox check, complete a test checkout, verify its order in My orders, replay the event and confirm one captured payment and one stock deduction.

Checkout has a 30-minute payment window. Resume a pending payment from Orders using its original gateway order. Recovery cancels expired mock orders and confirmed stock orders without a started gateway. It retries StockFlow cancellation until confirmed or flagged for review. After expiry, unresolved Razorpay orders require manual review because the gateway can still accept a payment.

Orders preserve product and price snapshots. The server verifies the gateway order, payment, amount and INR currency before marking an order paid. A cancellation request can stop checkout before gateway creation. An open payment window or a failed payment attempt can still lead to a later capture.

## API

Routes below use `/api/v1`. GET `/health` checks the process and GET `/ready` checks migrations. Browser writes require the configured Origin, the session cookie and an X-CSRF-Token obtained from GET `/auth/csrf`. Fetch a fresh token after login.

| Method | Path | Purpose |
| --- | --- | --- |
| POST | /auth/register, /auth/login, /auth/logout | Account and session |
| GET | /auth/me | Current customer |
| GET | /products, /products/:sku | Catalogue and availability |
| GET | /cart | Private cart and revision |
| POST | /cart/:sku | Add to the quantity already in the cart |
| PUT, DELETE | /cart/:sku | Set absolute quantity or remove |
| POST | /checkout | Send revision and stable Idempotency-Key |
| POST | /payments/verify | Verify Checkout callback |
| POST | /webhooks/razorpay | Signed raw gateway event |
| GET | /orders, /orders/:id | Customer history and snapshot |
| GET | /orders/:id/payment | Resume a pending payment |
| POST | /orders/:id/cancel | Request full eligible cancellation |

## Recovery and operator review

The web process checks due work on startup and every two minutes while awake. PostgreSQL retains stock request bytes, receipt references, retries and payment events. Failed recovery backs off and routes repeated failures to REVIEW. Stop and restart the web container to exercise startup recovery.

```sh
docker compose exec web node scripts/pending-orders.js
```

Use the local order ID and receipt to compare StockFlow order status and movements with the Razorpay **test** dashboard. For uncertain gateway creation, identify the order by its unique receipt before considering another attempt. For a late capture after cancellation, verify whether goods were restored and inspect the charge. Keep ambiguous orders in REVIEW for operator resolution. Refunds require a separate manual decision. Preserve provider identifiers and the reconciliation outcome.

## Verification

```sh
docker compose up -d --wait test-db
docker compose exec web npm test
docker compose stop test-db
```

Tests run migrations in the isolated PostgreSQL test service. They cover authentication, CSRF, catalogue, cart ownership and concurrency, checkout replay, signatures, recovery and cancellation. Remote provider calls in the checkout suite use deterministic test responses. Public deployment and end-to-end sandbox verification are separate release steps.
