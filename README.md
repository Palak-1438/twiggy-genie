# Twiggy Genie

🚀 LIVE DEMO: https://twiggy-genie-8504.onrender.com

🔌 MCP Endpoint: https://twiggy-genie-8504.onrender.com/mcp

Full-stack AI food-ordering platform built with **Next.js (App Router)**, **TypeScript**, **Node.js**, **SQLite (`node:sqlite`)**, the **Official MCP TypeScript SDK (`@modelcontextprotocol/sdk`)**, **Gemini API (`@google/genai`)**, and **Tailwind CSS**.

## Live Demo & Verification Overview

- **Live Web App & Genie Chat:** https://twiggy-genie-8504.onrender.com
- **Remote MCP Server (Streamable HTTP):** `https://twiggy-genie-8504.onrender.com/mcp`
- **Health Endpoint:** https://twiggy-genie-8504.onrender.com/api/health (`200 OK` — SQLite connected, `120` restaurants, `3000` dishes, `gemini-3.5-flash-lite` configured)
- **GitHub Repository:** https://github.com/Palak-1438/twiggy-genie

### AI Ordering Workflow

1. **Authentication & User Isolation:** Users authenticate via Bearer tokens (`/api/auth/register`, `/api/auth/login`, or `POST /api/eval/token`), with strict per-user isolation on carts, confirmation previews, and orders.
2. **Restaurant & Menu Discovery (`src/lib/genie.ts`, `server/gemini.ts`):** Genie queries restaurants and menus using the MCP tools (`search_restaurants`, `get_menu`), applying backend diet/allergen filtering (`src/lib/validation.ts`), Haversine distance-based ETA calculation (`src/lib/geo.ts`), and prompt-injection stripping on restaurant/dish descriptions.
3. **Multi-Turn Cart Management:** Genie adds, sets, or removes items via `add_to_cart` and inspects state via `view_cart`, while backend rules block orders from closed restaurants (`409 RESTAURANT_CLOSED`).
4. **Atomic Preview & Explicit Confirmation Gate:** Before placing an order, Genie calls `preview_order` to generate an atomic, 5-minute expiring, single-use `confirmation_id` bound to a SHA-256 `cart_hash`, shows the itemized summary, and waits for explicit user approval (plus a second confirmation for orders above `₹2,000`).
5. **Placement & Order Lifecycle:** Upon confirmation, `place_order` validates cart integrity and creates the order, then `track_order` and `cancel_order` manage lifecycle states (`PLACED` → `CONFIRMED` → `PREPARING` → `OUT_FOR_DELIVERY` → `DELIVERED` / `CANCELLED`).

### MCP Integration (`/mcp`)

- Implemented with `@modelcontextprotocol/sdk` (`McpServer`, `WebStandardStreamableHTTPServerTransport`, and `InMemoryTransport`), exposing Streamable HTTP (`POST`, `GET`, `DELETE` with CORS support) at `https://twiggy-genie-8504.onrender.com/mcp`.
- Exposes all eight exact tools with Bearer auth propagation: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, and `cancel_order`.
- Genie invokes the same MCP server over `InMemoryTransport` while external MCP clients connect over HTTP at `/mcp`.

### Live Test Results (`https://twiggy-genie-8504.onrender.com`)

| Check | Command / Scope | Result |
| --- | --- | --- |
| **Live Health Check** | `GET /api/health` | `200 OK` (`120` restaurants, `3000` dishes, `gemini_configured: true`) |
| **Integration & MCP Suite** | `TEST_BASE_URL=https://twiggy-genie-8504.onrender.com npm run test` | **11/11 passed**, `0` failed |
| **Live 25-Intent Evaluation** | `EVAL_BASE_URL=https://twiggy-genie-8504.onrender.com npx tsx scripts/eval.ts --limit=25` | **25/25** Backend + MCP policy checks passed; **25/25** live Gemini chat turns passed (`0` failed, `0` skipped) |
| **Live 4-Turn Genie E2E Flow** | Multi-turn flow (`Chaat Hub 1` dosa → update qty to 2 → confirm `₹686` → track `ORD-179CA8DD`) | **Passed** (`PLACED`, tracked via `track_order`) |
| **Earlier Local Full Verification (`1aafae7`)** | `npm run test:unit`, `npm run test:gemini`, `npm run verify` | **6/6** unit tests, `gemini-3.5-flash-lite` pass, **11/11** integration, **40/40** Backend+MCP & Gemini turns |

## Features Implemented

1. **Commerce REST API (`/api/*`)**
   - Auth & Eval Token Issuance (`POST /api/auth/register`, `POST /api/auth/login`, `GET/PATCH /api/auth/me`, `POST /api/eval/token`).
   - Strict Bearer JWT authentication (`Authorization: Bearer <token>`) and per-user data isolation (`401` unauthenticated, `403` cross-user access).
   - Seeded catalog with all **120 restaurants (`R001`–`R120`)** and **3,000 dishes (`D0001`–`D3000`)** across 6 Indian cities.
   - Backend dietary (`jain`, `veg`, `egg`, `nonveg`) and allergen (`peanut`, `tree_nut`, `dairy`, `gluten`, `soy`, `egg`, `shellfish`) validation in menu filtering, cart mutation, order preview, and order placement.
   - Distance-based ETA calculation (`prep_minutes + travel_minutes` via Haversine distance).
   - Closed restaurant enforcement (`is_open: false` blocks cart & order placement with `409 RESTAURANT_CLOSED`).
   - Atomic, expiring (5 min TTL), single-use `confirmation_id` tokens with SHA-256 cart integrity verification (`409 CART_MODIFIED` on stale previews) and `> ₹2,000` additional confirmation (`428 HIGH_VALUE_CONFIRMATION_REQUIRED`).
   - Prompt-injection neutralization on restaurant & dish metadata (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`).
   - Full order lifecycle simulator (`PLACED` → `CONFIRMED` → `PREPARING` → `OUT_FOR_DELIVERY` → `DELIVERED` / `CANCELLED`) with automatic time-elapsed progression and manual stage-stepping (`/api/orders/:id/advance`).

2. **Remote Streamable HTTP MCP Server (`/mcp`)**
   - Uses `@modelcontextprotocol/sdk` (`McpServer` + `WebStandardStreamableHTTPServerTransport`).
   - Enforces Bearer authentication and per-user session isolation across `POST`, `GET`, and `DELETE` requests.
   - Exposes all eight exact tools:
     - `search_restaurants`
     - `get_menu`
     - `add_to_cart`
     - `view_cart`
     - `preview_order`
     - `place_order`
     - `track_order`
     - `cancel_order`

3. **Genie AI Chat Web Application (`/`)**
   - Powered by `@google/genai` with MCP tool execution via `InMemoryTransport` + `Client` connected to the same `McpServer`.
   - Runtime guardrails enforce preview-before-ordering, explicit user confirmation, secondary confirmation above ₹2,000, clarifying questions on ambiguous requests, multi-turn cart edits, and prompt-injection resistance.

---

## Setup & Local Development

### Prerequisites
- Node.js `>= 22.5` (tested on Node `v25.1.0` with built-in `node:sqlite`)
- npm `>= 10`

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure Environment Variables
Copy `.env.example` to `.env` and set your Gemini API key:
```bash
cp .env.example .env
```
Variables in `.env`:
```env
GEMINI_API_KEY=your_google_ai_studio_key
GEMINI_MODEL=gemini-3.5-flash-lite
AUTH_SECRET=change-me-in-production
# Optional: if set, POST /api/eval/token checks x-eval-secret header or body.secret
# EVAL_SECRET=
DATABASE_PATH=./data/twiggy.db
```

### 3. Verify Gemini API Connectivity
```bash
npm run test:gemini
```

### 4. Seed the SQLite Database
```bash
npm run seed
```
*(The server also seeds automatically on first request if the SQLite database is empty.)*

### 5. Run the Application
```bash
npm run dev
```
Or build and run in production mode:
```bash
npm run build
npm run start
```
Open `http://localhost:3000`.

---

## `POST /api/eval/token` Contract

Issues a signed Bearer token and creates/updates an isolated evaluator user row in SQLite.

**Request (`application/json`):**
```json
{
  "user_id": "eval_user_01",
  "profile": {
    "diet": "veg",
    "allergens": ["peanut"],
    "city": "Bengaluru",
    "budget": 350
  }
}
```
*(Also accepts top-level `diet`, `allergens`, `city`, `address`, `lat`, `lng`, `budget`, `userId`, `name`, `email`. If `EVAL_SECRET` is configured, pass `x-eval-secret` header or `secret` in body.)*

**Response (`200 OK`):**
```json
{
  "token": "<signed-jwt>",
  "access_token": "<signed-jwt>",
  "token_type": "Bearer",
  "expires_in": 86400,
  "user": {
    "id": "eval_user_01",
    "name": "Eval User (eval_user_01)",
    "email": "eval_user_01@eval.twiggy.local",
    "diet": "veg",
    "allergens": ["peanut"],
    "city": "Bengaluru",
    "address": "MG Road, Bengaluru 560001",
    "lat": 12.96801,
    "lng": 77.5871,
    "budget": 350,
    "is_eval": true,
    "created_at": "..."
  }
}
```

---

## Running Tests & Evaluations

Start the server (`npm run start` or `npm run dev`), then run:

### Unit Tests
```bash
npm run test:unit
```

### Integration & Security Suite
```bash
npm run test
```
Tests health/seeding, `POST /api/eval/token`, auth isolation, dietary/allergen blocking, closed restaurant restrictions, distance-based ETA, atomic single-use confirmation tokens, cart integrity hashing, ₹2,000 confirmation gate, prompt-injection sanitization, order lifecycle simulation, and Streamable HTTP `/mcp` via `@modelcontextprotocol/sdk/client`.

### All-in-One Automated Verification (Builds/Starts Server + Runs Integration & 40-Intent Eval)
```bash
npm run verify
```

### 40-Intent Evaluation Script
```bash
npm run eval
# or run a subset (minimum 25):
npx tsx scripts/eval.ts --limit=25
```

---

## Render Deployment

- **Blueprint / Manual Config:** Deployable on Render via [`render.yaml`](./render.yaml) as a single Node.js web service serving Next.js UI, REST API, and `/mcp`.

### Option A: One-Click Render Blueprint (`render.yaml`)

1. Sign in to [Render Dashboard](https://dashboard.render.com) with your GitHub account.
2. Click **New +** → **Blueprint**.
3. Connect/select repository **`Palak-1438/twiggy-genie`** (`main` branch). Render detects [`render.yaml`](render.yaml).
4. Enter the required manual secret when prompted:
   - `GEMINI_API_KEY`: your Google AI Studio API key (`https://aistudio.google.com/apikey`).
   *(All other variables — `NODE_VERSION=22`, `NODE_NO_WARNINGS=1`, `DATABASE_PATH=/var/data/twiggy.db`, `GEMINI_MODEL=gemini-3.5-flash-lite`, `CORS_ORIGIN=*`, and auto-generated `AUTH_SECRET` — are preconfigured in `render.yaml`.)*
5. Click **Apply** / **Create Resources**.

> **Persistent Storage Note:** `render.yaml` configures a **1 GB Persistent Disk** mounted at `/var/data` (`DATABASE_PATH=/var/data/twiggy.db`) so SQLite data persists across restarts and redeploys. Render Persistent Disks require the `starter` (paid) instance plan. If deploying on Render's `free` tier without a persistent disk, remove the `disk:` block and change `plan: starter` to `plan: free` in `render.yaml` (and set `DATABASE_PATH=./data/twiggy.db`); the catalog still auto-seeds on every boot, though user orders reset when the container sleeps/redeploys.

### Post-Deployment Verification

Once Render reports **Live**, run the automated suite against your public URL:

```bash
TEST_BASE_URL=https://<your-service>.onrender.com npm run test
EVAL_BASE_URL=https://<your-service>.onrender.com npx tsx scripts/eval.ts --limit=25
```

Or check health directly:
```bash
curl https://<your-service>.onrender.com/api/health
```

### Generic Docker / VM Deployment

1. Ensure Node.js `>= 22.13.0` is available (for built-in `node:sqlite`).
2. Set `GEMINI_API_KEY`, `AUTH_SECRET`, `DATABASE_PATH=/var/data/twiggy.db` (mount persistent disk at `/var/data`), and optional `EVAL_SECRET`.
3. Build and start (Next.js automatically binds `$PORT` on `0.0.0.0`):
   ```bash
   npm ci --include=dev
   npm run build
   npm run seed && npm run start
   ```
