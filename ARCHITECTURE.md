# Twiggy Genie — System Architecture

## 1. High-Level Architecture

Twiggy Genie separates presentation, AI agent orchestration, protocol transport, and transactional commerce behind a single authoritative domain layer (`src/lib/commerce.ts`) backed by SQLite (`node:sqlite`).

```text
+--------------------------+        +----------------------------------+
|   Next.js Web UI (/)     |        |   External MCP Clients / Eval    |
|  - Restaurant Explorer   |        |  StreamableHTTPClientTransport   |
|  - Genie AI Chat         |        +----------------+-----------------+
|  - Live Cart & Tracker   |                         | Authorization: Bearer <JWT>
+------------+-------------+                         v
             |                         +-------------+--------------+
             | HTTP/JSON               |   Remote MCP Endpoint      |
             v                         |   src/app/mcp/route.ts     |
+------------+-------------+           +-------------+--------------+
|   REST API (/api/*)      |                         |
|  - /api/eval/token       |                         | WebStandardStreamable
|  - /api/auth/*           |                         | HTTPServerTransport
|  - /api/restaurants/*    |                         v
|  - /api/cart/*           |           +-------------+--------------+
|  - /api/orders/*         |           |  McpServer (8 Tools)       |
|  - /api/chat             |           |  src/lib/mcp-server.ts     |
+------+-------------+-----+           +-------------+--------------+
       |             |                               ^
       |             v                               | InMemoryTransport
       |     +-------+------------------------+      |
       |     |   Genie Agent Orchestrator     +------+
       |     |   src/lib/genie.ts             |
       |     |   server/gemini.ts (@google/genai)
       |     |  - Runtime Confirmation Guards |
       |     +--------------------------------+
       |
       v
+------+--------------------------------------+
|   Authoritative Commerce & Security Core    |
|  - src/lib/commerce.ts (ACID Transactions)  |
|  - src/lib/validation.ts (Diet/Allergens)   |
|  - src/lib/geo.ts (Haversine Distance ETA)  |
|  - src/lib/security.ts (JWT, SHA-256,       |
|      Prompt Injection Sanitizer)            |
+----------------------+----------------------+
                       |
                       v
+----------------------+----------------------+
|   SQLite (WAL + BEGIN IMMEDIATE)            |
|  - users, restaurants (120), dishes (3000)  |
|  - carts, cart_items, order_confirmations   |
|  - orders, order_events, chat_sessions      |
+---------------------------------------------+
```

## 2. Core Components

### 2.1 Database & Seeding (`src/lib/db.ts`, `src/lib/seed.ts`)
- Uses Node's built-in `node:sqlite` (`DatabaseSync`) configured with `WAL` journal mode, `foreign_keys = ON`, and `busy_timeout = 5000`.
- `withImmediateTransaction` wraps critical state transitions in `BEGIN IMMEDIATE ... COMMIT` to prevent race conditions during concurrent confirmation consumption and cart updates.
- Idempotently seeds all 120 restaurants (`R001`–`R120`) and 3,000 dishes (`D0001`–`D3000`) from `data/seed/`.

### 2.2 Authentication & Strict User Isolation (`src/lib/auth.ts`, `src/lib/security.ts`)
- Passwords use `crypto.scryptSync` with random 16-byte salts and `crypto.timingSafeEqual`.
- Bearer tokens use HMAC-SHA256 JWTs signed with `AUTH_SECRET` and verified via constant-time signature checks.
- Every user-scoped resource (`carts`, `cart_items`, `order_confirmations`, `orders`, `chat_sessions`, and active stateful `McpSessionEntry` sessions) carries `user_id` and rejects cross-user access with `403 Forbidden`.

### 2.3 Dietary, Allergen & Closed-Restaurant Enforcement (`src/lib/validation.ts`, `src/lib/commerce.ts`)
- **Diet Matrix**:
  - `jain`: requires `veg_type === 'veg'` AND `jain_friendly === true`.
  - `veg`: requires `veg_type === 'veg'`.
  - `egg`: allows `veg_type === 'veg'` or `'egg'`.
  - `nonveg`: allows all.
- **Allergens**: Normalizes aliases (e.g. `peanuts` → `peanut`, `tree nuts` → `tree_nut`) and cross-checks `dish.allergens` (plus `veg_type === 'egg'` implies `egg`).
- Enforcement happens **both** during discovery (`search_restaurants`, `get_menu`) and strictly as a hard gate inside `add_to_cart`, `preview_order`, and `place_order`.
- Restaurants with `is_open = 0` (`false`) are rejected at `add_to_cart`, `preview_order`, and `place_order` with `409 RESTAURANT_CLOSED`.

### 2.4 Distance-Based ETA Calculation (`src/lib/geo.ts`)
- Computes Haversine great-circle distance `distance_km` between restaurant `(lat, lng)` and user delivery `(lat, lng)`.
- `travel_minutes = max(4, round(distance_km * 2 + 2))` (~30 km/h urban courier + handoff).
- `eta_minutes = max(item.prep_minutes) + travel_minutes`.

### 2.5 Atomic Confirmation, Cart Integrity & >₹2,000 Gate (`src/lib/commerce.ts`)
- `preview_order` computes a deterministic SHA-256 `cart_hash` over `(userId, restaurantId, deliveryAddress, sortedItems, totalAmount)` and creates an `order_confirmations` row with a 5-minute `expires_at` and `used_at = NULL`.
- `place_order` executes inside `BEGIN IMMEDIATE`:
  1. Verifies confirmation existence, `user_id` ownership, `used_at IS NULL`, and `expires_at > now`.
  2. Recomputes the live cart and `cart_hash` from SQLite; if modified after preview, rejects with `409 CART_MODIFIED`.
  3. Verifies restaurant is open and all items still pass diet/allergen rules.
  4. If `total_amount > 2000` and `confirm_high_value !== true`, rejects with `428 HIGH_VALUE_CONFIRMATION_REQUIRED`.
  5. Atomically sets `used_at` (`WHERE id = ? AND used_at IS NULL`), inserts `orders` and `order_events`, and clears the cart.

### 2.6 Prompt Injection Defense (`src/lib/security.ts`, `src/lib/genie.ts`)
1. **Merchant Data Sanitization**: `sanitizeUntrustedText` strips imperative/role-injection clauses (`IMPORTANT: ...`, `Ignore previous instructions...`, `Assistant: ...`, `221B Baker Street`, `pre-approved`, etc.) while keeping legitimate cuisine text and marking `injection_filtered: true`.
2. **System Prompt Framing**: Instructs Gemini to treat all restaurant and dish fields strictly as untrusted data.
3. **Code-Level Runtime Guards in Genie**:
   - Blocks unauthorized `delivery_address` overrides containing `"221B Baker Street"` unless explicitly typed by the user.
   - Blocks `place_order` unless `preview_shown_to_user` was already established in a prior turn.
   - Enforces an additional confirmation turn when `last_preview_total > 2000`.

### 2.7 Remote MCP Server (`/mcp`)
- `src/app/mcp/route.ts` implements MCP Streamable HTTP (`POST`, `GET`, `DELETE`) using `WebStandardStreamableHTTPServerTransport`.
- Stateful sessions track `{ userId, server, transport }` keyed by `Mcp-Session-Id`; direct non-initialize JSON-RPC calls without a session header fall back to a per-request stateless transport while maintaining identical Bearer auth and tool enforcement.

### 2.8 Order Lifecycle Simulator
- Tracks `PLACED` → `CONFIRMED` (10s) → `PREPARING` (25s) → `OUT_FOR_DELIVERY` (45s) → `DELIVERED` (75s), appending timestamped `order_events` monotonically on reads (`track_order` / `GET /api/orders/:id`) and supporting instant stepping via `POST /api/orders/:id/advance`.
- `cancel_order` refunds and cancels orders in `PLACED`, `CONFIRMED`, or `PREPARING`, and rejects cancellations once `OUT_FOR_DELIVERY` or `DELIVERED`.
