# 420 Beans — Demo V1 (Local, Runnable)

This guide starts a **local demo** of the 420 Beans website from `C:\420beans-impl`.

## What this demo is
- **Real UI:** homepage, catalog, product detail, cart, blog, admin editor.
- **Local demo server:** serves static files and **explicit mock/demo API responses**.
- **No real Stripe payment.** Checkout goes to a local demo success page.
- **No remote DB writes.** Admin/product/blog demo data is local/mock.
- **No production changes.**

## Prerequisites
- Node.js installed (project tested with Node 24).
- Working directory: `C:\420beans-impl`

## Start (clean terminal)
```powershell
cd C:\420beans-impl
npm run demo
```

Expected console:
- `420 Beans DEMO server (LOCAL DEMO MODE - no real Stripe, no remote DB writes)`
- Local URLs printed.

## URLs
- Home: http://localhost:4173/
- Shop section: http://localhost:4173/#shop
- Product detail: open any product from the shop
- Blog: http://localhost:4173/blog.html
- Admin (demo): http://localhost:4173/admin/index.html?demo=1
- Demo success page: http://localhost:4173/success.html?session_id=cs_demo_420beans0001&demo=1

## Demo flow (recommended)
1. Open Home, switch BG/EN.
2. Open a product, choose weight, add to cart.
3. Change quantity / remove / reload (cart persists).
4. Click checkout: you will be redirected to a **demo success page** (no real Stripe).
5. Open Blog: demo published articles are shown.
6. Open Admin (`?demo=1`): create/edit draft, wait for autosave, reload, restore draft.

## What is real vs mocked
**Real (local code):**
- Storefront UI, product detail, cart logic, language switch, autosave/recovery logic.

**Mocked/local demo only:**
- `/api/products` served from local `products.json`.
- `/api/checkout` returns local demo redirect (no Stripe session).
- `/api/order-status` returns confirmed paid only for `cs_demo_*`.
- `/api/posts` returns local demo published posts.
- Admin demo mode (`?demo=1`) hides login locally and shows "DEMO MODE" banner; no remote DB writes.

## Not verified / not production-ready
- Real Stripe test/live payments.
- Real Supabase/remote DB reads/writes, RLS/policies, migrations.
- Production deployment.
- Full responsive QA and full failure matrix.

## Stop
Press `Ctrl+C` in the terminal running the demo server.

## Automated demo test
```powershell
cd C:\420beans-impl
npm run test:demo
```
This runs `e2e/demo-v1.spec.cjs` (starts its own demo server on port 4174).