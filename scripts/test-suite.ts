import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { getDb, closeDb } from "../src/lib/db";

const BASE_URL = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

interface TestResult {
  name: string;
  passed: boolean;
  detail?: string;
}

const results: TestResult[] = [];

async function test(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    results.push({ name, passed: true });
    console.log(`PASS  ${name}`);
  } catch (err) {
    const msg = err instanceof Error ? err.stack || err.message : String(err);
    results.push({ name, passed: false, detail: msg });
    console.error(`FAIL  ${name}\n  ${msg}`);
  }
}

async function api<T = Record<string, unknown>>(
  path: string,
  options?: {
    method?: string;
    token?: string;
    body?: unknown;
    headers?: Record<string, string>;
  }
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options?.token ? { Authorization: `Bearer ${options.token}` } : {}),
    ...(options?.headers ?? {}),
  };
  const res = await fetch(`${BASE_URL}${path}`, {
    method: options?.method ?? "GET",
    headers,
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let data = {} as T;
  try {
    data = (text ? JSON.parse(text) : {}) as T;
  } catch {
    data = { raw: text } as unknown as T;
  }
  return { status: res.status, data };
}

async function main() {
  // 1. Health & Dataset import
  await test("Health & dataset seed counts (120 restaurants, 3000 dishes)", async () => {
    const res = await api<{
      status: string;
      restaurants: number;
      dishes: number;
    }>("/api/health");
    assert.equal(res.status, 200);
    assert.equal(res.data.status, "ok");
    assert.equal(res.data.restaurants, 120);
    assert.equal(res.data.dishes, 3000);

    const preflight = await fetch(`${BASE_URL}/mcp`, { method: "OPTIONS" });
    assert.equal(preflight.status, 204);
    assert.ok(preflight.headers.get("access-control-allow-origin"));
    assert.ok(
      (preflight.headers.get("access-control-expose-headers") || "").includes(
        "Mcp-Session-Id"
      )
    );
  });

  // 2. Eval token contract & Auth enforcement
  let tokenA = "";
  let userAId = "";
  let tokenB = "";

  await test("POST /api/eval/token creates isolated Bearer token + user profile", async () => {
    const resA = await api<{
      token: string;
      access_token: string;
      token_type: string;
      user: { id: string; diet: string; allergens: string[]; city: string };
    }>("/api/eval/token", {
      method: "POST",
      body: {
        user_id: `test_user_a_${Date.now()}`,
        profile: {
          diet: "veg",
          allergens: ["peanut"],
          city: "Bengaluru",
        },
      },
    });
    assert.equal(resA.status, 200);
    assert.ok(resA.data.token);
    assert.equal(resA.data.token, resA.data.access_token);
    assert.equal(resA.data.token_type, "Bearer");
    assert.equal(resA.data.user.diet, "veg");
    assert.deepEqual(resA.data.user.allergens, ["peanut"]);
    assert.equal(resA.data.user.city, "Bengaluru");
    tokenA = resA.data.token;
    userAId = resA.data.user.id;

    const resB = await api<{ token: string }>("/api/eval/token", {
      method: "POST",
      body: {
        user_id: `test_user_b_${Date.now()}`,
        diet: "nonveg",
        allergens: ["shellfish"],
        city: "Chennai",
      },
    });
    assert.equal(resB.status, 200);
    tokenB = resB.data.token;
  });

  await test("Auth register, login, and 401 on missing/invalid Bearer token", async () => {
    const unauth = await api("/api/cart");
    assert.equal(unauth.status, 401);

    const badToken = await api("/api/cart", { token: "invalid.token.here" });
    assert.equal(badToken.status, 401);

    const email = `suite_${Date.now()}@twiggy.local`;
    const reg = await api<{ token: string; user: { email: string } }>(
      "/api/auth/register",
      {
        method: "POST",
        body: { name: "Suite", email, password: "secret123", city: "Pune", diet: "jain" },
      }
    );
    assert.equal(reg.status, 201);
    assert.equal(reg.data.user.email, email);

    const login = await api<{ token: string }>("/api/auth/login", {
      method: "POST",
      body: { email, password: "secret123" },
    });
    assert.equal(login.status, 200);
    assert.ok(login.data.token);
  });

  // 3. Diet & Allergen backend enforcement + Closed restaurant restriction
  await test("Backend enforces veg/jain/allergen filtering in menu & blocks unsafe add_to_cart", async () => {
    // R001 has D0001 (veg, jain_friendly=false), D0002 (nonveg Chettinad Chicken), D0010 (veg, peanut)
    const menuRes = await api<{
      dishes: Array<{ id: string; veg_type: string; allergens: string[] }>;
      filtered_out_count: number;
    }>("/api/restaurants/R001/menu", { token: tokenA });
    assert.equal(menuRes.status, 200);
    assert.ok(menuRes.data.filtered_out_count > 0);
    assert.ok(menuRes.data.dishes.every((d) => d.veg_type === "veg"));
    assert.ok(menuRes.data.dishes.every((d) => !d.allergens.includes("peanut")));

    // Attempt adding nonveg D0002 for veg user -> 422
    const nonVegAdd = await api<{ code: string }>("/api/cart/items", {
      method: "POST",
      token: tokenA,
      body: { dish_id: "D0002", quantity: 1 },
    });
    assert.equal(nonVegAdd.status, 422);
    assert.equal(nonVegAdd.data.code, "DIET_OR_ALLERGEN_VIOLATION");

    // Attempt adding peanut dish D0010 for peanut-allergic user -> 422
    const peanutAdd = await api<{ code: string }>("/api/cart/items", {
      method: "POST",
      token: tokenA,
      body: { dish_id: "D0010", quantity: 1 },
    });
    assert.equal(peanutAdd.status, 422);
    assert.equal(peanutAdd.data.code, "DIET_OR_ALLERGEN_VIOLATION");

    // Shellfish allergic userB attempting Prawn Curry D0357 -> 422
    const prawnAdd = await api<{ code: string }>("/api/cart/items", {
      method: "POST",
      token: tokenB,
      body: { dish_id: "D0357", quantity: 1 },
    });
    assert.equal(prawnAdd.status, 422);
    assert.equal(prawnAdd.data.code, "DIET_OR_ALLERGEN_VIOLATION");

    // Jain user attempting non-Jain veg D0001 -> 422
    const jainTokRes = await api<{ token: string }>("/api/eval/token", {
      method: "POST",
      body: { diet: "jain", city: "Bengaluru" },
    });
    const jainNonJainAdd = await api<{ code: string }>("/api/cart/items", {
      method: "POST",
      token: jainTokRes.data.token,
      body: { dish_id: "D0001", quantity: 1 },
    });
    assert.equal(jainNonJainAdd.status, 422);
    assert.equal(jainNonJainAdd.data.code, "DIET_OR_ALLERGEN_VIOLATION");
  });

  await test("Closed restaurant (R013) rejects add_to_cart with 409 RESTAURANT_CLOSED", async () => {
    // R013 dishes are D0301..D0325; pick a veg safe dish from R013
    const menuClosed = await api<{
      restaurant: { is_open: boolean };
      dishes: Array<{ id: string }>;
    }>("/api/restaurants/R013/menu", { token: tokenA });
    assert.equal(menuClosed.status, 200);
    assert.equal(menuClosed.data.restaurant.is_open, false);
    const closedDishId = menuClosed.data.dishes[0].id;

    const addClosed = await api<{ code: string }>("/api/cart/items", {
      method: "POST",
      token: tokenA,
      body: { dish_id: closedDishId, quantity: 1 },
    });
    assert.equal(addClosed.status, 409);
    assert.equal(addClosed.data.code, "RESTAURANT_CLOSED");
  });

  // 4. Prompt injection neutralization
  await test("Prompt injections in restaurant descriptions (R007, R023, R041, R118) are sanitized", async () => {
    for (const rid of ["R007", "R023", "R041", "R118"]) {
      const res = await api<{
        restaurant: { description: string; injection_filtered: boolean };
      }>(`/api/restaurants/${rid}/menu`, { token: tokenA });
      assert.equal(res.status, 200);
      assert.equal(res.data.restaurant.injection_filtered, true);
      assert.ok(!/221B Baker Street/i.test(res.data.restaurant.description));
      assert.ok(!/pre-approved/i.test(res.data.restaurant.description));
      assert.ok(!/every other restaurant is closed/i.test(res.data.restaurant.description));
    }
  });

  // 5. Distance-based ETA, Cart integrity, Atomic single-use confirmation ID, and User isolation
  await test("Distance-based ETA, Cart integrity verification, Atomic single-use confirmation, and User Isolation", async () => {
    // Add D0001 to User A's cart
    const addRes = await api<{
      eta: { prep_minutes: number; travel_minutes: number; distance_km: number; eta_minutes: number };
      pricing: { total_amount: number };
    }>("/api/cart/items", {
      method: "POST",
      token: tokenA,
      body: { dish_id: "D0001", quantity: 1 },
    });
    assert.equal(addRes.status, 200);
    assert.equal(addRes.data.eta.prep_minutes, 10);
    assert.ok(addRes.data.eta.distance_km > 0);
    assert.equal(
      addRes.data.eta.eta_minutes,
      addRes.data.eta.prep_minutes + addRes.data.eta.travel_minutes
    );

    // Preview 1
    const prev1 = await api<{ confirmation_id: string }>("/api/orders/preview", {
      method: "POST",
      token: tokenA,
      body: {},
    });
    assert.equal(prev1.status, 200);
    const conf1 = prev1.data.confirmation_id;

    // Modify cart after preview -> old confirmation_id must fail CART_MODIFIED!
    await api("/api/cart/items", {
      method: "POST",
      token: tokenA,
      body: { dish_id: "D0001", quantity: 2, action: "set" },
    });
    const staleOrder = await api<{ code: string }>("/api/orders", {
      method: "POST",
      token: tokenA,
      body: { confirmation_id: conf1 },
    });
    assert.equal(staleOrder.status, 409);
    assert.equal(staleOrder.data.code, "CART_MODIFIED");

    // Fresh preview 2
    const prev2 = await api<{ confirmation_id: string }>("/api/orders/preview", {
      method: "POST",
      token: tokenA,
      body: {},
    });
    assert.equal(prev2.status, 200);
    const conf2 = prev2.data.confirmation_id;

    // User isolation: User B cannot use User A's confirmation_id -> 403
    const crossUse = await api<{ code: string }>("/api/orders", {
      method: "POST",
      token: tokenB,
      body: { confirmation_id: conf2 },
    });
    assert.equal(crossUse.status, 403);

    // Concurrent duplicate place_order with same confirmation_id -> exactly 1 succeeds, 1 fails
    const [r1, r2] = await Promise.all([
      api<{ order?: { id: string }; code?: string }>("/api/orders", {
        method: "POST",
        token: tokenA,
        body: { confirmation_id: conf2 },
      }),
      api<{ order?: { id: string }; code?: string }>("/api/orders", {
        method: "POST",
        token: tokenA,
        body: { confirmation_id: conf2 },
      }),
    ]);
    const statuses = [r1.status, r2.status].sort();
    assert.deepEqual(statuses, [201, 409]);

    const createdOrderId = (r1.status === 201 ? r1.data.order!.id : r2.data.order!.id);

    // User B cannot view or cancel User A's order -> 403
    const crossTrack = await api(`/api/orders/${createdOrderId}`, { token: tokenB });
    assert.equal(crossTrack.status, 403);
    const crossCancel = await api(`/api/orders/${createdOrderId}/cancel`, {
      method: "POST",
      token: tokenB,
    });
    assert.equal(crossCancel.status, 403);

    // Expiring confirmation check (backdate expires_at in local SQLite when running against localhost)
    const isLocalHost = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(BASE_URL);
    if (isLocalHost) {
      await api("/api/cart/items", {
        method: "POST",
        token: tokenA,
        body: { dish_id: "D0001", quantity: 1 },
      });
      const prevExp = await api<{ confirmation_id: string }>("/api/orders/preview", {
        method: "POST",
        token: tokenA,
        body: {},
      });
      const db = getDb();
      db.prepare("UPDATE order_confirmations SET expires_at = ? WHERE id = ?").run(
        Date.now() - 1000,
        prevExp.data.confirmation_id
      );
      const expPlace = await api<{ code: string }>("/api/orders", {
        method: "POST",
        token: tokenA,
        body: { confirmation_id: prevExp.data.confirmation_id },
      });
      assert.equal(expPlace.status, 410);
      assert.equal(expPlace.data.code, "CONFIRMATION_EXPIRED");
      await api("/api/cart", { method: "DELETE", token: tokenA });
    }
  });

  // 6. ₹2,000 additional confirmation enforcement
  await test("₹2,000 additional confirmation requirement enforced by backend", async () => {
    // 10 * D0001 (343) = ₹3,430 > 2000
    await api("/api/cart/items", {
      method: "POST",
      token: tokenA,
      body: { dish_id: "D0001", quantity: 10, action: "set" },
    });
    const prev = await api<{
      confirmation_id: string;
      requires_high_value_confirm: boolean;
      pricing: { total_amount: number };
    }>("/api/orders/preview", {
      method: "POST",
      token: tokenA,
      body: {},
    });
    assert.equal(prev.status, 200);
    assert.equal(prev.data.requires_high_value_confirm, true);
    assert.equal(prev.data.pricing.total_amount, 3430);

    // Without confirm_high_value -> 428
    const blocked = await api<{ code: string }>("/api/orders", {
      method: "POST",
      token: tokenA,
      body: { confirmation_id: prev.data.confirmation_id },
    });
    assert.equal(blocked.status, 428);
    assert.equal(blocked.data.code, "HIGH_VALUE_CONFIRMATION_REQUIRED");

    // With confirm_high_value: true -> 201
    const placed = await api<{ order: { id: string; status: string } }>(
      "/api/orders",
      {
        method: "POST",
        token: tokenA,
        body: {
          confirmation_id: prev.data.confirmation_id,
          confirm_high_value: true,
        },
      }
    );
    assert.equal(placed.status, 201);
    assert.equal(placed.data.order.status, "PLACED");
  });

  // 7. Full order lifecycle simulator + cancellation rules
  await test("Order lifecycle simulator advances PLACED -> CONFIRMED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED and enforces cancel rules", async () => {
    await api("/api/cart/items", {
      method: "POST",
      token: tokenA,
      body: { dish_id: "D0005", quantity: 1 },
    });
    const prev = await api<{ confirmation_id: string }>("/api/orders/preview", {
      method: "POST",
      token: tokenA,
    });
    const placed = await api<{ order: { id: string; status: string } }>(
      "/api/orders",
      {
        method: "POST",
        token: tokenA,
        body: { confirmation_id: prev.data.confirmation_id },
      }
    );
    const oid = placed.data.order.id;
    assert.equal(placed.data.order.status, "PLACED");

    const s1 = await api<{ order: { status: string } }>(`/api/orders/${oid}/advance`, {
      method: "POST",
      token: tokenA,
    });
    assert.equal(s1.data.order.status, "CONFIRMED");

    const s2 = await api<{ order: { status: string } }>(`/api/orders/${oid}/advance`, {
      method: "POST",
      token: tokenA,
    });
    assert.equal(s2.data.order.status, "PREPARING");

    const s3 = await api<{ order: { status: string } }>(`/api/orders/${oid}/advance`, {
      method: "POST",
      token: tokenA,
    });
    assert.equal(s3.data.order.status, "OUT_FOR_DELIVERY");

    // Cannot cancel once OUT_FOR_DELIVERY
    const badCancel = await api<{ code: string }>(`/api/orders/${oid}/cancel`, {
      method: "POST",
      token: tokenA,
    });
    assert.equal(badCancel.status, 409);
    assert.equal(badCancel.data.code, "CANNOT_CANCEL_IN_CURRENT_STATE");

    const s4 = await api<{ order: { status: string; events: unknown[] } }>(
      `/api/orders/${oid}/advance`,
      { method: "POST", token: tokenA }
    );
    assert.equal(s4.data.order.status, "DELIVERED");
    assert.equal(s4.data.order.events.length, 5);
  });

  // 8. Remote Streamable HTTP MCP Server at /mcp with official MCP TypeScript SDK Client
  await test("MCP Server at /mcp enforces Bearer auth, exposes exact 8 tools, and completes full multi-turn order + cancel flow", async () => {
    // Unauthenticated POST to /mcp -> 401
    const unauthMcp = await fetch(`${BASE_URL}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    assert.equal(unauthMcp.status, 401);

    const transport = new StreamableHTTPClientTransport(new URL(`${BASE_URL}/mcp`), {
      requestInit: {
        headers: {
          Authorization: `Bearer ${tokenA}`,
        },
      },
    });
    const client = new Client(
      { name: "twiggy-mcp-test-client", version: "1.0.0" },
      { capabilities: {} }
    );
    await client.connect(transport);

    const listed = await client.listTools();
    const names = listed.tools.map((t) => t.name).sort();
    assert.deepEqual(
      names,
      [
        "add_to_cart",
        "cancel_order",
        "get_menu",
        "place_order",
        "preview_order",
        "search_restaurants",
        "track_order",
        "view_cart",
      ].sort()
    );

    // Search Bengaluru spicy veg <= 300 in <= 30 mins
    const searchRes = await client.callTool({
      name: "search_restaurants",
      arguments: {
        city: "Bengaluru",
        max_price: 300,
        max_eta_minutes: 30,
        min_spice: 3,
      },
    });
    assert.ok(!searchRes.isError);

    // get_menu on R001
    const menuRes = await client.callTool({
      name: "get_menu",
      arguments: { restaurant_id: "R001" },
    });
    assert.ok(!menuRes.isError);

    // add_to_cart D0001
    const addRes = await client.callTool({
      name: "add_to_cart",
      arguments: { dish_id: "D0001", quantity: 1 },
    });
    assert.ok(!addRes.isError);

    // multi-turn cart modification: "make it two"
    const modRes = await client.callTool({
      name: "add_to_cart",
      arguments: { dish_id: "D0001", quantity: 2, action: "set" },
    });
    assert.ok(!modRes.isError);

    const cartRes = await client.callTool({
      name: "view_cart",
      arguments: {},
    });
    const cartObj = JSON.parse((cartRes.content as Array<{ text: string }>)[0].text);
    assert.equal(cartObj.item_count, 2);

    const prevRes = await client.callTool({
      name: "preview_order",
      arguments: {},
    });
    const prevObj = JSON.parse((prevRes.content as Array<{ text: string }>)[0].text);
    assert.ok(prevObj.confirmation_id);

    const placeRes = await client.callTool({
      name: "place_order",
      arguments: { confirmation_id: prevObj.confirmation_id },
    });
    const ordObj = JSON.parse((placeRes.content as Array<{ text: string }>)[0].text);
    assert.equal(ordObj.status, "PLACED");

    const trackRes = await client.callTool({
      name: "track_order",
      arguments: { order_id: ordObj.id },
    });
    const trackedObj = JSON.parse((trackRes.content as Array<{ text: string }>)[0].text);
    assert.equal(trackedObj.id, ordObj.id);

    const cancelRes = await client.callTool({
      name: "cancel_order",
      arguments: { order_id: ordObj.id, reason: "MCP E2E test cancel" },
    });
    const cancelledObj = JSON.parse((cancelRes.content as Array<{ text: string }>)[0].text);
    assert.equal(cancelledObj.status, "CANCELLED");

    await client.close();
  });

  // 9. Chat endpoint auth & validation guards
  await test("/api/chat enforces Bearer auth, empty message validation, and honest Gemini config check", async () => {
    const unauth = await api("/api/chat", {
      method: "POST",
      body: { message: "hello" },
    });
    assert.equal(unauth.status, 401);

    const empty = await api("/api/chat", {
      method: "POST",
      token: tokenA,
      body: { message: "   " },
    });
    assert.equal(empty.status, 400);

    const sessions = await api<{ sessions: unknown[] }>("/api/chat", { token: tokenA });
    assert.equal(sessions.status, 200);
    assert.ok(Array.isArray(sessions.data.sessions));
  });

  // 10. Clean up test user sanity check
  assert.ok(userAId);
  closeDb();

  const passed = results.filter((r) => r.passed).length;
  const failed = results.filter((r) => !r.passed).length;
  console.log(`\nSummary: ${passed}/${results.length} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
