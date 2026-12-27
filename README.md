# 🍃 Twiggy Genie

> **From conversation to cuisine.**

🚀 **LIVE DEMO:** **[https://twiggy-genie-8504.onrender.com](https://twiggy-genie-8504.onrender.com)**  
🔌 **MCP Endpoint:** **[https://twiggy-genie-8504.onrender.com/mcp](https://twiggy-genie-8504.onrender.com/mcp)** *(Bearer-authenticated Streamable HTTP)*  
💚 **Health Check:** **[https://twiggy-genie-8504.onrender.com/api/health](https://twiggy-genie-8504.onrender.com/api/health)**

[![Live Demo](https://img.shields.io/badge/Live_Demo-twiggy--genie-10b981?style=for-the-badge)](https://twiggy-genie-8504.onrender.com)
[![MCP Server](https://img.shields.io/badge/MCP-Streamable_HTTP_(8_Tools)-6366f1?style=for-the-badge)](https://twiggy-genie-8504.onrender.com/mcp)
[![Gemini Model](https://img.shields.io/badge/Gemini-gemini--3.5--flash--lite-4285f4?style=for-the-badge)](https://aistudio.google.com)
[![Unit Tests](https://img.shields.io/badge/Unit_Tests-6%2F6_Passing-16a34a?style=for-the-badge)](#testing--evaluation-results)
[![Integration & MCP](https://img.shields.io/badge/Integration_%26_MCP-11%2F11_Passing-16a34a?style=for-the-badge)](#testing--evaluation-results)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.13.0-339933?style=for-the-badge)](https://nodejs.org/)

---

## Overview

**Twiggy Genie** is a full-stack AI food-ordering platform built with **Next.js (App Router)**, **TypeScript**, **Node.js SQLite (`node:sqlite`)**, the **Official MCP TypeScript SDK**, and the **Google Gen AI SDK (`@google/genai`)**.

Instead of trusting an LLM to handle safety or transactions directly in prose, Twiggy Genie binds its conversational assistant (**Genie**) and external MCP agents to one authoritative transactional backend (`src/lib/commerce.ts`). Every search, menu lookup, cart mutation, checkout preview, confirmation, and cancellation flows through schema-validated **MCP tools** backed by SQLite `BEGIN IMMEDIATE` transactions, backend dietary/allergen enforcement, Haversine ETA calculations, and multi-layer prompt-injection defenses.

---

## Core Features

| Feature | Implementation Highlights |
| --- | --- |
| **Gemini-Powered Conversational Ordering** | Multi-turn agent (`src/lib/genie.ts`, `server/gemini.ts`) powered by `@google/genai` (`gemini-3.5-flash-lite`) with clarifying questions on vague prompts, multi-turn cart edits, and automatic retry on transient `429`/`503` errors. |
| **Restaurant Discovery** | Filter **120 restaurants (`R001`–`R120`)** across 6 Indian cities (`Bengaluru`, `Mumbai`, `Delhi`, `Hyderabad`, `Pune`, `Chennai`) by city, cuisine, dish name, max price, max ETA, spice range (`0–5`), open status, and token-based fuzzy matching. |
| **Menu Browsing** | Inspect **3,000 dishes (`D0001`–`D3000`)** with per-dish safety compatibility reasons (`diet_compatible`, `allergen_safe`, `safe`), distance-adjusted ETA, and optional `include_unsafe=true` UI indicators. |
| **Smart Cart Management** | Multi-turn `add`, `set`, and `remove` operations with single-restaurant cart locking (`clear_existing` opt-in), quantity bounds (`1–50`), delivery address updates, and `409 RESTAURANT_CLOSED` blocking for closed restaurants. |
| **Order Preview & Confirmation** | `preview_order` verifies the live cart and mints an atomic, **5-minute TTL**, **single-use** `confirmation_id` bound to a SHA-256 `cart_hash`. Genie is blocked in code from calling `place_order` before showing a preview and receiving user confirmation. |
| **Order Tracking & Simulation** | Tracks `PLACED` → `CONFIRMED` (10s) → `PREPARING` (25s) → `OUT_FOR_DELIVERY` (45s) → `DELIVERED` (75s) with timestamped timeline events (`order_events`), manual stage advancing (`POST /api/orders/:id/advance`), and pre-dispatch cancellation (`PLACED`, `CONFIRMED`, `PREPARING`). |
| **Dietary & Allergen Protection** | Authoritative backend matrix for `jain`, `veg`, `egg`, and `nonveg` plus normalized allergens (`peanut`, `tree_nut`, `dairy`, `gluten`, `soy`, `egg`, `shellfish`, including `veg_type === "egg"` fallback checks) enforced in search, menus, cart mutations, preview, and placement. |
| **Budget Guardrails** | Flags orders exceeding a user's saved `budget` in previews and enforces a hard **₹2,000 high-value threshold** (`428 HIGH_VALUE_CONFIRMATION_REQUIRED`) requiring explicit `confirm_high_value: true` plus an extra conversational confirmation turn. |

---

## AI & MCP Integration

Twiggy Genie implements both an **in-process MCP client** for Genie and a **remote Streamable HTTP MCP server** on the same codebase:

- **Shared MCP Tool Server (`src/lib/mcp-server.ts`):** Built with `McpServer` (`@modelcontextprotocol/sdk`) and `zod` schemas, delegating directly to `src/lib/commerce.ts` with authenticated `UserProfile` scoping.
- **Genie Orchestrator (`src/lib/genie.ts`):** Connects a real `@modelcontextprotocol/sdk` `Client` to `createTwiggyMcpServer(user)` over `InMemoryTransport.createLinkedPair()`, translating Gemini `functionCalls` into genuine MCP tool executions (`MAX_STEPS = 8`) while enforcing code-level approval and prompt-injection guards before execution.
- **Remote Streamable HTTP Endpoint (`src/app/mcp/route.ts`):** Uses `WebStandardStreamableHTTPServerTransport` across `POST`, `GET` (SSE), and `DELETE`, with CORS preflight handled by `src/middleware.ts`. Requires `Authorization: Bearer <token>`, isolates stateful sessions (`Mcp-Session-Id`) per `userId`, and supports stateless JSON-RPC fallback when `mcp-session-id` is omitted on non-`initialize` calls.

### MCP Tools (`8` Exact Tools)

| Exact Tool Name | Purpose | Key Inputs |
| --- | --- | --- |
| `search_restaurants` | Discover open restaurants with safe matching dishes and distance ETA | `city`, `query`, `cuisine`, `open_only`, `dish_query`, `max_price`, `max_eta_minutes`, `min_spice`, `max_spice`, `limit` |
| `get_menu` | Retrieve restaurant dishes filtered for diet & allergens plus dish ETA | `restaurant_id`, `query`, `max_price`, `min_spice`, `max_spice`, `include_unsafe` |
| `add_to_cart` | Add dishes, set exact quantities, or remove items from user cart | `dish_id`, `quantity`, `action` (`add` \| `set` \| `remove`), `clear_existing`, `delivery_address` |
| `view_cart` | Inspect current cart items, restaurant metadata, ETA, and totals | *(none)* |
| `preview_order` | Re-validate cart, calculate ETA, and mint expiring single-use `confirmation_id` | `delivery_address` |
| `place_order` | Atomically consume `confirmation_id`, verify `cart_hash`, and create order | `confirmation_id`, `confirm_high_value` |
| `track_order` | Read live order status and monotonic lifecycle event timeline | `order_id` *(optional; defaults to latest order)* |
| `cancel_order` | Cancel & mark `REFUNDED` before `OUT_FOR_DELIVERY` / `DELIVERED` | `order_id`, `reason` |

---

## System Architecture

```mermaid
flowchart TB
    UI["Next.js Web UI (/) - Catalog Explorer, Genie Chat & Tracker"]
    MCPClient["External MCP Clients / Eval Scripts (StreamableHTTPClientTransport)"]

    REST["Commerce & Auth REST API (/api/*) - Auth, Restaurants, Cart, Orders, Chat"]
    MCPRoute["Remote MCP Endpoint (/mcp) - WebStandardStreamableHTTPServerTransport"]

    Genie["Genie Agent Orchestrator (genie.ts + server/gemini.ts @google/genai)"]
    MCPServer["MCP Server (8 Exact Tools - src/lib/mcp-server.ts)"]

    Core["Authoritative Commerce & Security Core (commerce.ts, validation.ts, geo.ts, security.ts, auth.ts)"]
    DB["SQLite via node:sqlite (WAL + BEGIN IMMEDIATE - 120 Restaurants, 3000 Dishes, Orders, Carts)"]

    UI -->|HTTP/JSON + Bearer JWT| REST
    MCPClient -->|Bearer JWT + MCP Streamable HTTP| MCPRoute
    MCPRoute --> MCPServer

    REST --> Genie
    REST --> Core
    Genie <-->|InMemoryTransport| MCPServer
    MCPServer --> Core
    Core --> DB
```

For deep module-level notes, see [ARCHITECTURE.md](ARCHITECTURE.md).

---

## Technology Stack

Verified directly against [`package.json`](package.json), [`.node-version`](.node-version), [`next.config.ts`](next.config.ts), and application source files:

- **Framework & UI:** Next.js `^15.3.0` (App Router), React `^19.1.0`, Tailwind CSS `^4.1.0`, `lucide-react` `^0.511.0`
- **Language & Runtime:** TypeScript `^5.8.3`, Node.js `>=22.13.0` (built-in `node:sqlite`, `node:crypto`)
- **AI / LLM SDK:** `@google/genai` `^1.0.0` (default model: `gemini-3.5-flash-lite` in `server/gemini.ts`)
- **MCP Protocol:** `@modelcontextprotocol/sdk` `^1.12.0` (`McpServer`, `Client`, `WebStandardStreamableHTTPServerTransport`, `StreamableHTTPClientTransport`, `InMemoryTransport`), `zod` `^3.25.0`
- **Database:** SQLite via Node built-in `node:sqlite` (`DatabaseSync`, `WAL` mode, `foreign_keys = ON`, `busy_timeout = 5000`)
- **Test & Script Runner:** `tsx` `^4.19.4`

---

## Live Deployment & SQLite Persistence Notes

- **Live Web App & Genie UI:** https://twiggy-genie-8504.onrender.com
- **Remote MCP Server:** https://twiggy-genie-8504.onrender.com/mcp
- **Live Health Check:** https://twiggy-genie-8504.onrender.com/api/health
- **Deployment Blueprint:** [`render.yaml`](render.yaml) (single full-stack Node.js web service)

### Honest SQLite Persistence Limitations

- The live deployment currently reports `"storage": "local-sqlite"` at `/api/health` (`DATABASE_PATH` defaulting to `./data/twiggy.db` inside the container filesystem).
- Without an attached persistent disk/volume, **runtime user registrations, carts, confirmation IDs, chat sessions, and placed orders are ephemeral** and reset if the container sleeps, restarts, or redeploys.
- On startup or first API/MCP request, `ensureSeeded` (`src/lib/seed.ts`) automatically idempotently re-seeds all **120 restaurants**, **3,000 dishes**, and **4 demo accounts** (`aarav@twiggy.local`, `meera@twiggy.local`, `karthik@twiggy.local`, `neha@twiggy.local`).
- Single-node SQLite (`WAL` + `BEGIN IMMEDIATE`) provides strict transactional atomicity for one Node.js instance, rather than multi-instance horizontal scaling.
- For persistent production state on Render, [`render.yaml`](render.yaml) configures `plan: starter` with a `1 GB` Persistent Disk mounted at `/var/data` (`DATABASE_PATH=/var/data/twiggy.db`).

---

## Testing & Evaluation Results

All test results below reflect actual command outputs against the unchanged codebase (`ce717ce`):

### Verified in Current Verification Run

| Check | Command | Observed Result |
| --- | --- | --- |
| **Live Deployment Endpoints** | `GET /`, `GET /api/health`, GitHub links | `200 OK` (`restaurants: 120`, `dishes: 3000`, `gemini_configured: true`, `gemini_model: "gemini-3.5-flash-lite"`) |
| **Unit Test Suite** | `npm run test:unit` (`scripts/unit-tests.ts`) | **6/6 passed** (diet matrix, allergen normalization + egg fallback, Haversine distance ETA, 8/8 dataset prompt-injection sanitization, JWT/scrypt/cart-hash checks, Gemini model default & missing-key guard) |
| **Gemini API Connectivity** | `npm run test:gemini` (`scripts/test-gemini.ts`) | **Passed** on `gemini-3.5-flash-lite` (verified live text response + `search_restaurants` function call) |
| **Live Integration & MCP Suite** | `TEST_BASE_URL=https://twiggy-genie-8504.onrender.com npm run test` (`scripts/test-suite.ts`) | **11/11 passed, 0 failed** (seed counts, `OPTIONS /mcp` CORS, `/api/eval/token`, auth/401/403 isolation, diet/allergen `422` blocks, closed `R013` `409`, injection cleaning on `R007`/`R023`/`R041`/`R118`, distance ETA, `409 CART_MODIFIED`, atomic `[201, 409]` concurrency, `> ₹2,000` `428` gate, lifecycle `PLACED → DELIVERED` + cancel guard, Streamable HTTP `/mcp` with all 8 tools, `/api/chat` guards)* |

*\*Note: In remote (`non-localhost`) mode, `scripts/test-suite.ts` skips its direct SQLite `expires_at` backdating check (`confirmation expiry`) because it does not access the remote server's SQLite file directly.*

### Pre-Docs Live Evaluation & Full Local Verification (Unchanged Codebase)

- **Live 25-Intent Evaluation** (`EVAL_BASE_URL=https://twiggy-genie-8504.onrender.com npx tsx scripts/eval.ts --limit=25`):
  - **25/25** Backend + MCP policy checks passed
  - **25/25** live Genie AI chat turns passed (`0 failed, 0 skipped`)
- **Live Multi-Turn Genie E2E Flow (`https://twiggy-genie-8504.onrender.com`):** Verified 4-turn order flow (`Chaat Hub 1` dosa → `"actually make it two please"` → explicit confirmation → `ORD-179CA8DD`, `₹686`, `PLACED` → `track_order`).
- **Full Local All-in-One Verification** (`npm run verify` on commit `1aafae7`): **11/11** integration tests, **40/40** Backend + MCP policy checks, and **40/40** live Gemini chat turns passed.

### Available `package.json` Test Commands

```bash
npm run test:unit    # Offline domain, security, geo, sanitizer & Gemini config unit tests
npm run test:gemini  # Real Gemini API + function calling smoke test
npm run test         # 11-case integration + remote /mcp suite (supports TEST_BASE_URL=...)
npm run eval         # Full 40-intent evaluation (or: npx tsx scripts/eval.ts --limit=25)
npm run verify       # Starts production Next.js on VERIFY_PORT (3011) and runs test + 40-intent eval
```

---

## Local Installation & Setup

### Prerequisites

- **Node.js `>= 22.13.0`** (uses built-in `node:sqlite`)
- **npm**

### 1. Clone & Install

```bash
git clone https://github.com/Palak-1438/twiggy-genie.git
cd twiggy-genie
npm install
```

### 2. Configure Environment

Copy `.env.example` to `.env` (never commit `.env`):

```bash
cp .env.example .env
```

Add your Google AI Studio API key to `GEMINI_API_KEY` inside `.env`.

### 3. Verify Gemini, Seed SQLite & Run

```bash
npm run test:gemini
npm run seed
npm run dev
```

Or build and start the production server:

```bash
npm run build
npm run start
```

Then open [http://localhost:3000](http://localhost:3000).

---

## Environment Variables

All environment variables read by the codebase (`server/gemini.ts`, `src/lib/security.ts`, `src/lib/auth.ts`, `src/lib/db.ts`, `src/middleware.ts`, `scripts/*`):

| Variable | Required | Default / Behavior | Purpose |
| --- | --- | --- | --- |
| `GEMINI_API_KEY` | Yes (for Genie AI) | *(unset; also checks `GOOGLE_API_KEY`)* | Google AI Studio API key for server-side Gemini calls (`503 GEMINI_NOT_CONFIGURED` if missing) |
| `GEMINI_MODEL` | No | `gemini-3.5-flash-lite` | Override default Gemini model configured in `server/gemini.ts` |
| `AUTH_SECRET` | Recommended in prod | `twiggy-genie-local-dev-secret-2026` | HMAC-SHA256 signing secret for 24h Bearer JWT tokens |
| `EVAL_SECRET` | No | *(unset / optional)* | When set, `POST /api/eval/token` requires matching `x-eval-secret` header or JSON `secret` |
| `DATABASE_PATH` | No | `./data/twiggy.db` | SQLite file path (e.g. `/var/data/twiggy.db` on mounted disk) |
| `CORS_ORIGIN` | No | `*` | `Access-Control-Allow-Origin` header applied to `/api/*` and `/mcp` |

---

## REST & Evaluation API (`POST /api/eval/token`)

### Evaluation Token Endpoint

`POST /api/eval/token` creates or updates an isolated evaluator user row (`is_eval = true`) in SQLite and returns a signed `Bearer` JWT token:

```bash
curl -X POST https://twiggy-genie-8504.onrender.com/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{
    "user_id": "eval_user_01",
    "profile": {
      "diet": "veg",
      "allergens": ["peanut"],
      "city": "Bengaluru",
      "budget": 350
    }
  }'
```

*(Supports nested `profile` or top-level `user_id`/`userId`, `diet`, `allergens`, `city`, `address`, `lat`, `lng`, `budget`, `name`, `email`. If `EVAL_SECRET` is configured, include `-H "x-eval-secret: <secret>"` or `"secret"` in JSON.)*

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
    "created_at": "2026-12-27T00:00:00.000Z"
  }
}
```

### Complete Endpoint Reference

| Endpoint | Methods | Auth | Description |
| --- | --- | --- | --- |
| `/api/health` | `GET` | Public | SQLite connectivity, storage mode, dataset counts (`120`/`3000`), Gemini status & model |
| `/api/eval/token` | `POST` | Optional `EVAL_SECRET` | Issue isolated evaluator Bearer token & profile |
| `/api/auth/register` | `POST` | Public | Register account (`scrypt` password hash) & receive Bearer JWT (`201`) |
| `/api/auth/login` | `POST` | Public | Authenticate demo or registered user & receive Bearer JWT |
| `/api/auth/me` | `GET`, `PATCH` | Bearer JWT | Read or update dietary restrictions, allergens, city, address, or budget |
| `/api/restaurants` | `GET` | Optional Bearer JWT | Search restaurants (`city`, `query`, `cuisine`, `open_only`, `dish_query`, `max_price`, `max_eta_minutes`, `min_spice`, `max_spice`, `limit`, `lat`, `lng`) |
| `/api/restaurants/:id/menu` | `GET` | Optional Bearer JWT | Fetch menu with diet/allergen flags, ETA, and `include_unsafe` option |
| `/api/cart` | `GET`, `DELETE` | Bearer JWT | View or clear authenticated user's cart |
| `/api/cart/items` | `POST`, `PATCH` | Bearer JWT | Add, set (`PATCH` or `action`), or remove dishes (`409` closed/conflict, `422` safety violation) |
| `/api/orders/preview` | `POST` | Bearer JWT | Validate cart and mint 5-minute single-use `confirmation_id` + `cart_hash` |
| `/api/orders` | `GET`, `POST` | Bearer JWT | List user orders (`GET`) or place order (`POST`, requires `confirmation_id` + `confirm_high_value` if `> ₹2,000`) |
| `/api/orders/:id` | `GET` | Bearer JWT | Track order status and synced timeline events |
| `/api/orders/:id/advance` | `POST` | Bearer JWT | Step order lifecycle stage forward (`CONFIRMED` → `PREPARING` → `OUT_FOR_DELIVERY` → `DELIVERED`) |
| `/api/orders/:id/cancel` | `POST` | Bearer JWT | Cancel eligible orders (`PLACED`, `CONFIRMED`, `PREPARING`) and mark `REFUNDED` |
| `/api/chat` | `GET`, `POST`, `DELETE` | Bearer JWT | List/inspect sessions, run a Genie conversational turn, or delete a chat session |
| `/mcp` | `POST`, `GET`, `DELETE`, `OPTIONS` | Bearer JWT | Remote MCP Streamable HTTP server exposing all 8 tools |

---

## Safety & Security Architecture

- **Bearer Auth & Strict User Isolation (`src/lib/auth.ts`, `src/lib/security.ts`):** Passwords hashed with `crypto.scryptSync` + 16-byte random salt and `crypto.timingSafeEqual`; JWTs signed with HMAC-SHA256 (`24h` expiry). All carts, confirmation tokens, orders, chat sessions, and stateful MCP sessions enforce `user_id` ownership (`401` missing/invalid, `403` cross-user access).
- **Prompt Injection Neutralization (`src/lib/security.ts`, `src/lib/genie.ts`):**
  - Sanitizes merchant text fields via `sanitizeUntrustedText` (neutralizing poisoned dataset descriptions in `R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, and `R118` and flagging `injection_filtered: true`).
  - Frames all restaurant and dish fields as untrusted data inside Genie's system instructions.
  - Enforces runtime tool guards blocking unauthorized `"221B Baker Street"` address overrides unless explicitly requested by the user.
- **Transactional Integrity & Approval Gates (`src/lib/commerce.ts`, `src/lib/genie.ts`):**
  - Atomic `BEGIN IMMEDIATE` confirmation consumption (`WHERE id = ? AND user_id = ? AND used_at IS NULL AND expires_at > ?`).
  - Deterministic SHA-256 `cart_hash` verification rejects stale previews after cart edits (`409 CART_MODIFIED`).
  - Backend code blocks `place_order` before `preview_order` + explicit user approval, enforces closed-restaurant restrictions (`409 RESTAURANT_CLOSED`), enforces dietary/allergen compatibility (`422 DIET_OR_ALLERGEN_VIOLATION`), and requires double confirmation above `₹2,000` (`428 HIGH_VALUE_CONFIRMATION_REQUIRED`).
- **No Frontend Key Exposure:** `server/gemini.ts` throws immediately if invoked in a browser context, keeping `GEMINI_API_KEY` strictly server-side.

---

## Project Structure

```text
twiggy-genie/
├── .env.example                 # Placeholder environment configuration
├── .gitignore                   # Ignores .env*, data/twiggy.db*, node_modules, .next
├── .node-version                # Pinned Node version (22)
├── ARCHITECTURE.md              # Detailed system architecture documentation
├── next.config.ts               # Externalizes built-in node:sqlite
├── package.json                 # Dependencies and scripts (dev, build, start, seed, test*, eval, verify)
├── render.yaml                  # Render blueprint with optional /var/data disk configuration
├── server/
│   └── gemini.ts                # Server-only @google/genai client (gemini-3.5-flash-lite + retries)
├── data/seed/                   # 120 restaurants, 3,000 dishes (JSON/CSV), 40 evaluation intents
├── scripts/
│   ├── eval.ts                  # Multi-intent MCP + live Genie evaluation script
│   ├── seed.ts                  # CLI database seeder
│   ├── test-gemini.ts           # Live Gemini text + tool-calling check
│   ├── test-suite.ts            # 11-case REST, security, and Streamable HTTP /mcp integration tests
│   ├── unit-tests.ts            # 6 offline unit test suites
│   └── verify-all.ts            # Starts Next.js production server and runs integration + 40-intent eval
└── src/
    ├── middleware.ts            # CORS headers & OPTIONS preflight for /api/* and /mcp
    ├── app/
    │   ├── page.tsx             # Main web app entry
    │   ├── mcp/route.ts         # Streamable HTTP MCP server endpoint
    │   └── api/                 # Commerce, auth, eval token, health & Genie chat REST handlers
    ├── components/
    │   └── TwiggyApp.tsx        # 3-column Explorer, Genie Chat & Cart/Order Tracker UI
    └── lib/
        ├── auth.ts              # User management, auth & POST /api/eval/token
        ├── commerce.ts          # Authoritative domain logic & ACID SQLite transactions
        ├── db.ts                # node:sqlite connection, schema & BEGIN IMMEDIATE helper
        ├── genie.ts             # Gemini tool loop over InMemoryTransport MCP + runtime guardrails
        ├── geo.ts               # City defaults, Haversine distance & ETA calculation
        ├── http.ts              # Structured API error response mapping
        ├── mcp-server.ts        # McpServer registration of all 8 MCP tools
        ├── security.ts          # scrypt, JWT, SHA-256 cart_hash & prompt-injection sanitizer
        ├── seed.ts              # Idempotent dataset & demo-account seeder
        ├── types.ts             # Shared TypeScript domain interfaces
        └── validation.ts        # Diet compatibility & allergen normalization rules
```

---

## Future Improvements

- **Managed Database Backend:** Add an optional PostgreSQL or libSQL/Turso storage adapter for horizontal scaling and zero-loss persistence on serverless/ephemeral free tiers.
- **Persistent/Shared MCP Session Store:** Externalize stateful `Mcp-Session-Id` tracking beyond process memory for multi-instance deployments.
- **Streaming Chat Responses:** Stream Genie's progressive tool steps and final response tokens to the browser via Server-Sent Events (SSE).
- **Automated Rate Limiting & Payment Adapter:** Add per-user request throttling on `/api/chat` and `/mcp` plus webhook-backed payment confirmation.

---

## Hackathon Closing Note

Built for the **Twiggy Genie** hackathon challenge (**India AI Open, Round 2 — AI Engineer**), demonstrating how conversational LLMs and remote MCP tools can deliver fast, natural food ordering without ever compromising transactional integrity, dietary safety, or prompt-injection resilience.
