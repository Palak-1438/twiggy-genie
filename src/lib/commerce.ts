import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { getDb, toPlain, toPlainList, withImmediateTransaction } from "./db";
import { ensureSeeded } from "./seed";
import {
  calculateDistanceKm,
  calculateEtaBreakdown,
  calculateTravelMinutes,
  getCityDefaults,
  normalizeCity,
} from "./geo";
import { computeCartHash, sanitizeUntrustedText } from "./security";
import { validateDishForUser } from "./validation";
import type {
  CartItemDetail,
  CartView,
  Dish,
  DishWithSafety,
  OrderEvent,
  OrderPreview,
  OrderRecord,
  OrderStatus,
  Restaurant,
  SanitizedRestaurant,
  UserProfile,
} from "./types";

export const HIGH_VALUE_THRESHOLD = 2000;
export const CONFIRMATION_TTL_MS = 5 * 60 * 1000; // 5 minutes

export class CommerceError extends Error {
  status: number;
  code: string;
  details?: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = "CommerceError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

interface RawRestaurantRow extends Record<string, unknown> {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: number;
  price_band: number;
}

interface RawDishRow extends Record<string, unknown> {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: number;
  spice_level: number;
  allergens: string;
  price: number;
  prep_minutes: number;
  rating: number;
}

interface RawCartRow extends Record<string, unknown> {
  user_id: string;
  restaurant_id: string | null;
  delivery_address: string;
  delivery_lat: number | null;
  delivery_lng: number | null;
  updated_at: string;
}

interface RawOrderRow extends Record<string, unknown> {
  id: string;
  user_id: string;
  restaurant_id: string;
  restaurant_name: string;
  confirmation_id: string;
  status: OrderStatus;
  items_json: string;
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total_amount: number;
  eta_minutes: number;
  prep_minutes: number;
  travel_minutes: number;
  distance_km: number;
  delivery_address: string;
  delivery_lat: number;
  delivery_lng: number;
  payment_status: string;
  placed_at: number;
  updated_at: number;
  cancelled_at: number | null;
  cancellation_reason: string | null;
}

interface RawOrderEventRow extends Record<string, unknown> {
  id: number;
  order_id: string;
  status: OrderStatus;
  message: string;
  timestamp: number;
}

interface RawConfirmationRow extends Record<string, unknown> {
  id: string;
  user_id: string;
  restaurant_id: string;
  cart_hash: string;
  items_snapshot: string;
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total_amount: number;
  eta_minutes: number;
  prep_minutes: number;
  travel_minutes: number;
  distance_km: number;
  delivery_address: string;
  delivery_lat: number;
  delivery_lng: number;
  requires_high_value_confirm: number;
  high_value_confirmed: number;
  created_at: number;
  expires_at: number;
  used_at: number | null;
}

function rowToRestaurant(row: RawRestaurantRow): Restaurant {
  return {
    id: row.id,
    name: row.name,
    city: row.city,
    cuisine: row.cuisine,
    description: row.description,
    lat: row.lat,
    lng: row.lng,
    rating: row.rating,
    open_hours: row.open_hours,
    is_open: row.is_open === 1,
    price_band: row.price_band,
  };
}

export function sanitizeRestaurant(
  r: Restaurant,
  userCoords?: { lat: number; lng: number }
): SanitizedRestaurant {
  const { sanitized, injectionDetected } = sanitizeUntrustedText(r.description);
  const { sanitized: cleanName, injectionDetected: nameInj } =
    sanitizeUntrustedText(r.name);
  const out: SanitizedRestaurant = {
    ...r,
    name: nameInj ? cleanName : r.name,
    description: sanitized,
    injection_filtered: injectionDetected || nameInj,
  };

  if (userCoords) {
    const distance_km = calculateDistanceKm(
      r.lat,
      r.lng,
      userCoords.lat,
      userCoords.lng
    );
    const travel_minutes = calculateTravelMinutes(distance_km);
    out.distance_km = distance_km;
    out.travel_minutes = travel_minutes;
  }
  return out;
}

function rowToDish(row: RawDishRow): Dish {
  let parsedAllergens: string[] = [];
  try {
    parsedAllergens = JSON.parse(row.allergens || "[]");
  } catch {
    parsedAllergens = [];
  }
  const { sanitized, injectionDetected } = sanitizeUntrustedText(row.name);
  return {
    id: row.id,
    restaurant_id: row.restaurant_id,
    name: injectionDetected ? sanitized : row.name,
    veg_type: row.veg_type,
    jain_friendly: row.jain_friendly === 1,
    spice_level: row.spice_level,
    allergens: parsedAllergens,
    price: row.price,
    prep_minutes: row.prep_minutes,
    rating: row.rating,
  };
}

function getEffectiveCoords(
  user?: UserProfile | null,
  overrideCity?: string,
  overrideLat?: number,
  overrideLng?: number
): { city: string; lat: number; lng: number; address: string } {
  const targetCity = overrideCity
    ? normalizeCity(overrideCity)
    : user?.city
    ? normalizeCity(user.city)
    : "Bengaluru";
  const cityDefaults = getCityDefaults(targetCity);
  const useUserCoords =
    user && (!overrideCity || normalizeCity(user.city) === targetCity);
  const lat =
    typeof overrideLat === "number"
      ? overrideLat
      : useUserCoords
      ? user.lat
      : cityDefaults.lat;
  const lng =
    typeof overrideLng === "number"
      ? overrideLng
      : useUserCoords
      ? user.lng
      : cityDefaults.lng;
  const address = useUserCoords && user.address ? user.address : cityDefaults.defaultAddress;
  return { city: targetCity, lat, lng, address };
}

export interface SearchRestaurantsParams {
  city?: string;
  query?: string;
  cuisine?: string;
  open_only?: boolean;
  dish_query?: string;
  max_price?: number;
  max_eta_minutes?: number;
  min_spice?: number;
  max_spice?: number;
  limit?: number;
  lat?: number;
  lng?: number;
}

export function searchRestaurants(
  params: SearchRestaurantsParams,
  user?: UserProfile | null
): {
  city: string;
  total_matches: number;
  restaurants: Array<
    SanitizedRestaurant & {
      matching_dishes_count?: number;
      sample_safe_dishes?: DishWithSafety[];
      fuzzy_match?: boolean;
    }
  >;
  available_cuisines_in_city?: string[];
  note?: string;
} {
  const db = getDb();
  ensureSeeded(db);

  const coords = getEffectiveCoords(user, params.city, params.lat, params.lng);
  const whereClauses: string[] = [];
  const args: Array<string | number> = [];

  if (params.city || user?.city) {
    whereClauses.push("LOWER(city) = LOWER(?)");
    args.push(coords.city);
  }
  if (params.cuisine?.trim()) {
    whereClauses.push("LOWER(cuisine) LIKE LOWER(?)");
    args.push(`%${params.cuisine.trim()}%`);
  }

  const sql =
    "SELECT * FROM restaurants" +
    (whereClauses.length ? ` WHERE ${whereClauses.join(" AND ")}` : "");
  const rows = toPlainList<RawRestaurantRow>(db.prepare(sql).all(...args));
  let candidates = rows.map(rowToRestaurant);

  const queryText = params.query?.trim().toLowerCase() ?? "";
  let fuzzyMode = false;

  if (queryText) {
    const exactOrSub = candidates.filter(
      (r) =>
        r.name.toLowerCase().includes(queryText) ||
        r.cuisine.toLowerCase().includes(queryText) ||
        r.id.toLowerCase() === queryText
    );
    if (exactOrSub.length > 0) {
      candidates = exactOrSub;
    } else {
      // Token-based fuzzy match (handles e.g. "Spice House 7" vs "Dosa Junction 7" / "Spice Kitchen 79")
      fuzzyMode = true;
      const tokens = queryText
        .split(/\s+/)
        .map((t) => t.trim())
        .filter((t) => t.length > 0);
      const scored = candidates
        .map((r) => {
          const hay = `${r.name} ${r.cuisine} ${r.id}`.toLowerCase();
          const score = tokens.reduce(
            (acc, tok) => acc + (hay.includes(tok) ? 1 : 0),
            0
          );
          return { r, score };
        })
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score || b.r.rating - a.r.rating);

      if (scored.length > 0) {
        candidates = scored.map((x) => x.r);
      }
    }
  }

  // Open filtering: if open_only !== false, prefer open restaurants unless query explicitly matched only closed ones
  if (params.open_only !== false) {
    const openOnes = candidates.filter((r) => r.is_open);
    if (openOnes.length > 0 || !queryText) {
      candidates = openOnes;
    }
  }

  const needsDishFilter =
    Boolean(params.dish_query?.trim()) ||
    typeof params.max_price === "number" ||
    typeof params.max_eta_minutes === "number" ||
    typeof params.min_spice === "number" ||
    typeof params.max_spice === "number" ||
    Boolean(user);

  const dishQuery = params.dish_query?.trim().toLowerCase() ?? "";
  const enriched: Array<
    SanitizedRestaurant & {
      matching_dishes_count?: number;
      sample_safe_dishes?: DishWithSafety[];
      fuzzy_match?: boolean;
    }
  > = [];

  for (const r of candidates) {
    const sanitized = sanitizeRestaurant(r, { lat: coords.lat, lng: coords.lng });
    if (!needsDishFilter) {
      enriched.push({
        ...sanitized,
        ...(fuzzyMode ? { fuzzy_match: true } : {}),
      });
      continue;
    }

    const dishRows = toPlainList<RawDishRow>(
      db
        .prepare("SELECT * FROM dishes WHERE restaurant_id = ?")
        .all(r.id)
    );
    const dishes = dishRows.map(rowToDish);

    const matchingDishes: DishWithSafety[] = [];
    for (const d of dishes) {
      const safety = user
        ? validateDishForUser(d, user)
        : {
            diet_compatible: true,
            allergen_safe: true,
            safe: true,
            safety_reasons: [],
          };
      if (!safety.safe) continue;
      if (dishQuery && !d.name.toLowerCase().includes(dishQuery)) continue;
      if (typeof params.max_price === "number" && d.price > params.max_price)
        continue;
      if (typeof params.min_spice === "number" && d.spice_level < params.min_spice)
        continue;
      if (typeof params.max_spice === "number" && d.spice_level > params.max_spice)
        continue;
      const eta = d.prep_minutes + (sanitized.travel_minutes ?? 10);
      if (
        typeof params.max_eta_minutes === "number" &&
        eta > params.max_eta_minutes
      ) {
        continue;
      }
      matchingDishes.push({
        ...d,
        ...safety,
        eta_minutes: eta,
      });
    }

    const hasExplicitDishFilters =
      Boolean(dishQuery) ||
      typeof params.max_price === "number" ||
      typeof params.max_eta_minutes === "number" ||
      typeof params.min_spice === "number" ||
      typeof params.max_spice === "number";

    if (hasExplicitDishFilters && matchingDishes.length === 0) {
      continue;
    }

    matchingDishes.sort((a, b) => b.rating - a.rating || a.price - b.price);
    const minEta =
      matchingDishes.length > 0
        ? Math.min(...matchingDishes.map((d) => d.eta_minutes ?? 30))
        : undefined;

    enriched.push({
      ...sanitized,
      estimated_eta_minutes: minEta,
      matching_dishes_count: matchingDishes.length,
      sample_safe_dishes: matchingDishes.slice(0, 5),
      ...(fuzzyMode ? { fuzzy_match: true } : {}),
    });
  }

  enriched.sort(
    (a, b) =>
      Number(b.is_open) - Number(a.is_open) ||
      b.rating - a.rating ||
      (a.distance_km ?? 99) - (b.distance_km ?? 99)
  );

  const limit = Math.min(Math.max(params.limit ?? 12, 1), 50);
  if (enriched.length === 0) {
    const cuisineRows = toPlainList<{ cuisine: string }>(
      db
        .prepare(
          "SELECT DISTINCT cuisine FROM restaurants WHERE LOWER(city) = LOWER(?) AND is_open = 1 ORDER BY cuisine ASC"
        )
        .all(coords.city)
    );
    const availableCuisines = cuisineRows.map((c) => c.cuisine);
    return {
      city: coords.city,
      total_matches: 0,
      restaurants: [],
      available_cuisines_in_city: availableCuisines,
      note: `No matching restaurants/safe dishes found in ${coords.city} for those filters. Available open cuisines in ${coords.city}: ${availableCuisines.join(", ")}.`,
    };
  }
  return {
    city: coords.city,
    total_matches: enriched.length,
    restaurants: enriched.slice(0, limit),
  };
}

export interface GetMenuParams {
  restaurant_id: string;
  query?: string;
  max_price?: number;
  min_spice?: number;
  max_spice?: number;
  include_unsafe?: boolean;
}

export function getMenu(
  params: GetMenuParams,
  user?: UserProfile | null
): {
  restaurant: SanitizedRestaurant;
  dishes: DishWithSafety[];
  total_dishes: number;
  filtered_out_count: number;
  filtered_out_summary: string[];
} {
  const db = getDb();
  ensureSeeded(db);

  const restRow = toPlain<RawRestaurantRow>(
    db
      .prepare("SELECT * FROM restaurants WHERE id = ?")
      .get(params.restaurant_id.trim())
  );
  if (!restRow) {
    throw new CommerceError(
      404,
      "RESTAURANT_NOT_FOUND",
      `Restaurant '${params.restaurant_id}' not found.`
    );
  }

  const restaurantRaw = rowToRestaurant(restRow);
  const coords = getEffectiveCoords(user, restaurantRaw.city);
  const restaurant = sanitizeRestaurant(restaurantRaw, {
    lat: coords.lat,
    lng: coords.lng,
  });

  const dishRows = toPlainList<RawDishRow>(
    db
      .prepare("SELECT * FROM dishes WHERE restaurant_id = ? ORDER BY id ASC")
      .all(restaurant.id)
  );

  const q = params.query?.trim().toLowerCase() ?? "";
  const allDishes: DishWithSafety[] = [];
  const filteredReasons = new Set<string>();
  let filteredOutCount = 0;

  for (const row of dishRows) {
    const dish = rowToDish(row);
    const safety = user
      ? validateDishForUser(dish, user)
      : {
          diet_compatible: true,
          allergen_safe: true,
          safe: true,
          safety_reasons: [],
        };
    const eta = dish.prep_minutes + (restaurant.travel_minutes ?? 10);

    if (q && !dish.name.toLowerCase().includes(q)) continue;
    if (typeof params.max_price === "number" && dish.price > params.max_price)
      continue;
    if (typeof params.min_spice === "number" && dish.spice_level < params.min_spice)
      continue;
    if (typeof params.max_spice === "number" && dish.spice_level > params.max_spice)
      continue;

    if (!safety.safe && !params.include_unsafe) {
      filteredOutCount += 1;
      for (const r of safety.safety_reasons) filteredReasons.add(r);
      continue;
    }

    allDishes.push({
      ...dish,
      ...safety,
      eta_minutes: eta,
    });
  }

  return {
    restaurant,
    dishes: allDishes,
    total_dishes: allDishes.length,
    filtered_out_count: filteredOutCount,
    filtered_out_summary: [...filteredReasons],
  };
}

function buildCartView(db: DatabaseSync, user: UserProfile): CartView {
  const cartRow = toPlain<RawCartRow>(
    db.prepare("SELECT * FROM carts WHERE user_id = ?").get(user.id)
  );

  const itemRows = toPlainList<
    RawDishRow & { quantity: number }
  >(
    db
      .prepare(`
        SELECT d.*, ci.quantity
        FROM cart_items ci
        JOIN dishes d ON d.id = ci.dish_id
        WHERE ci.user_id = ?
        ORDER BY d.id ASC
      `)
      .all(user.id)
  );

  const deliveryAddress =
    cartRow?.delivery_address?.trim() ||
    user.address ||
    getCityDefaults(user.city).defaultAddress;
  const deliveryLat = cartRow?.delivery_lat ?? user.lat;
  const deliveryLng = cartRow?.delivery_lng ?? user.lng;

  if (itemRows.length === 0 || !cartRow?.restaurant_id) {
    return {
      user_id: user.id,
      restaurant: null,
      items: [],
      item_count: 0,
      pricing: {
        subtotal: 0,
        delivery_fee: 0,
        taxes: 0,
        total_amount: 0,
      },
      eta: null,
      delivery_address: deliveryAddress,
      delivery_lat: deliveryLat,
      delivery_lng: deliveryLng,
      requires_high_value_confirm: false,
      high_value_threshold: HIGH_VALUE_THRESHOLD,
      updated_at: cartRow?.updated_at ?? new Date().toISOString(),
    };
  }

  const restRow = toPlain<RawRestaurantRow>(
    db
      .prepare("SELECT * FROM restaurants WHERE id = ?")
      .get(cartRow.restaurant_id)
  );
  if (!restRow) {
    throw new CommerceError(404, "RESTAURANT_NOT_FOUND", "Cart restaurant not found.");
  }

  const restaurant = sanitizeRestaurant(rowToRestaurant(restRow), {
    lat: deliveryLat,
    lng: deliveryLng,
  });

  const items: CartItemDetail[] = itemRows.map((row) => {
    const dish = rowToDish(row);
    return {
      dish_id: dish.id,
      name: dish.name,
      veg_type: dish.veg_type,
      jain_friendly: dish.jain_friendly,
      spice_level: dish.spice_level,
      allergens: dish.allergens,
      unit_price: dish.price,
      quantity: row.quantity,
      line_total: dish.price * row.quantity,
      prep_minutes: dish.prep_minutes,
    };
  });

  const subtotal = items.reduce((s, i) => s + i.line_total, 0);
  const delivery_fee = 0;
  const taxes = 0;
  const total_amount = subtotal + delivery_fee + taxes;
  const maxPrep = Math.max(...items.map((i) => i.prep_minutes));
  const eta = calculateEtaBreakdown({
    restaurantLat: restaurant.lat,
    restaurantLng: restaurant.lng,
    userLat: deliveryLat,
    userLng: deliveryLng,
    prepMinutes: maxPrep,
  });

  return {
    user_id: user.id,
    restaurant,
    items,
    item_count: items.reduce((s, i) => s + i.quantity, 0),
    pricing: {
      subtotal,
      delivery_fee,
      taxes,
      total_amount,
    },
    eta,
    delivery_address: deliveryAddress,
    delivery_lat: deliveryLat,
    delivery_lng: deliveryLng,
    requires_high_value_confirm: total_amount > HIGH_VALUE_THRESHOLD,
    high_value_threshold: HIGH_VALUE_THRESHOLD,
    updated_at: cartRow.updated_at,
  };
}

export function viewCart(user: UserProfile): CartView {
  const db = getDb();
  ensureSeeded(db);
  return buildCartView(db, user);
}

export function clearCart(user: UserProfile): CartView {
  const db = getDb();
  ensureSeeded(db);
  withImmediateTransaction(db, () => {
    db.prepare("DELETE FROM cart_items WHERE user_id = ?").run(user.id);
    db.prepare(`
      INSERT INTO carts (user_id, restaurant_id, delivery_address, delivery_lat, delivery_lng, updated_at)
      VALUES (?, NULL, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        restaurant_id = NULL,
        updated_at = excluded.updated_at
    `).run(user.id, user.address, user.lat, user.lng, new Date().toISOString());
  });
  return buildCartView(db, user);
}

export interface AddToCartParams {
  dish_id: string;
  quantity?: number;
  action?: "add" | "set" | "remove";
  clear_existing?: boolean;
  delivery_address?: string;
  delivery_lat?: number;
  delivery_lng?: number;
}

export function addToCart(
  user: UserProfile,
  params: AddToCartParams
): CartView {
  const db = getDb();
  ensureSeeded(db);

  const action = params.action ?? "add";
  const quantity = params.quantity ?? (action === "remove" ? 0 : 1);

  if (!Number.isInteger(quantity) || (action === "add" && quantity < 1) || quantity < 0 || quantity > 50) {
    throw new CommerceError(
      400,
      "INVALID_QUANTITY",
      "Quantity must be a positive integer (1..50), or 0 with action='set'/'remove'."
    );
  }

  withImmediateTransaction(db, () => {
    const dishRow = toPlain<RawDishRow>(
      db.prepare("SELECT * FROM dishes WHERE id = ?").get(params.dish_id.trim())
    );
    if (!dishRow) {
      throw new CommerceError(
        404,
        "DISH_NOT_FOUND",
        `Dish '${params.dish_id}' not found.`
      );
    }
    const dish = rowToDish(dishRow);

    const restRow = toPlain<RawRestaurantRow>(
      db
        .prepare("SELECT * FROM restaurants WHERE id = ?")
        .get(dish.restaurant_id)
    );
    if (!restRow) {
      throw new CommerceError(404, "RESTAURANT_NOT_FOUND", "Restaurant not found.");
    }
    const restaurant = rowToRestaurant(restRow);

    const existingCart = toPlain<RawCartRow>(
      db.prepare("SELECT * FROM carts WHERE user_id = ?").get(user.id)
    );
    const existingItemsCountRow = db
      .prepare("SELECT COUNT(*) as cnt FROM cart_items WHERE user_id = ?")
      .get(user.id) as { cnt: number };

    const isRemoving = action === "remove" || (action === "set" && quantity === 0);

    if (!isRemoving) {
      // Closed restaurant restriction
      if (!restaurant.is_open) {
        throw new CommerceError(
          409,
          "RESTAURANT_CLOSED",
          `${restaurant.name} (${restaurant.id}) is currently closed and not accepting orders.`
        );
      }

      // Mandatory backend diet and allergen validation
      const safety = validateDishForUser(dish, user);
      if (!safety.safe) {
        throw new CommerceError(
          422,
          "DIET_OR_ALLERGEN_VIOLATION",
          `Cannot add '${dish.name}' (${dish.id}): ${safety.safety_reasons.join("; ")}.`,
          {
            dish_id: dish.id,
            dish_name: dish.name,
            reasons: safety.safety_reasons,
          }
        );
      }

      // Single-restaurant cart isolation check
      if (
        existingCart?.restaurant_id &&
        existingCart.restaurant_id !== restaurant.id &&
        existingItemsCountRow.cnt > 0
      ) {
        if (!params.clear_existing) {
          throw new CommerceError(
            409,
            "DIFFERENT_RESTAURANT_IN_CART",
            `Your cart already contains items from restaurant ${existingCart.restaurant_id}. Clear the cart or pass clear_existing=true to switch to ${restaurant.name}.`
          );
        }
        db.prepare("DELETE FROM cart_items WHERE user_id = ?").run(user.id);
      }
    }

    const now = new Date().toISOString();
    const nextAddress =
      params.delivery_address?.trim() ||
      existingCart?.delivery_address ||
      user.address ||
      getCityDefaults(user.city).defaultAddress;
    const nextLat =
      typeof params.delivery_lat === "number"
        ? params.delivery_lat
        : existingCart?.delivery_lat ?? user.lat;
    const nextLng =
      typeof params.delivery_lng === "number"
        ? params.delivery_lng
        : existingCart?.delivery_lng ?? user.lng;

    if (isRemoving) {
      db.prepare(
        "DELETE FROM cart_items WHERE user_id = ? AND dish_id = ?"
      ).run(user.id, dish.id);
      const remaining = db
        .prepare("SELECT COUNT(*) as cnt FROM cart_items WHERE user_id = ?")
        .get(user.id) as { cnt: number };
      db.prepare(`
        INSERT INTO carts (user_id, restaurant_id, delivery_address, delivery_lat, delivery_lng, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET
          restaurant_id = excluded.restaurant_id,
          updated_at = excluded.updated_at
      `).run(
        user.id,
        remaining.cnt > 0 ? existingCart?.restaurant_id ?? restaurant.id : null,
        nextAddress,
        nextLat,
        nextLng,
        now
      );
      return;
    }

    db.prepare(`
      INSERT INTO carts (user_id, restaurant_id, delivery_address, delivery_lat, delivery_lng, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        restaurant_id = excluded.restaurant_id,
        delivery_address = excluded.delivery_address,
        delivery_lat = excluded.delivery_lat,
        delivery_lng = excluded.delivery_lng,
        updated_at = excluded.updated_at
    `).run(user.id, restaurant.id, nextAddress, nextLat, nextLng, now);

    if (action === "set") {
      db.prepare(`
        INSERT INTO cart_items (user_id, dish_id, quantity)
        VALUES (?, ?, ?)
        ON CONFLICT(user_id, dish_id) DO UPDATE SET quantity = excluded.quantity
      `).run(user.id, dish.id, quantity);
    } else {
      db.prepare(`
        INSERT INTO cart_items (user_id, dish_id, quantity)
        VALUES (?, ?, ?)
        ON CONFLICT(user_id, dish_id) DO UPDATE SET quantity = MIN(50, cart_items.quantity + excluded.quantity)
      `).run(user.id, dish.id, quantity);
    }
  });

  return buildCartView(db, user);
}

export function previewOrder(
  user: UserProfile,
  params?: {
    delivery_address?: string;
    delivery_lat?: number;
    delivery_lng?: number;
  }
): OrderPreview {
  const db = getDb();
  ensureSeeded(db);

  return withImmediateTransaction(db, () => {
    // Allow optional delivery address update right before preview
    if (
      params?.delivery_address ||
      typeof params?.delivery_lat === "number" ||
      typeof params?.delivery_lng === "number"
    ) {
      const existing = toPlain<RawCartRow>(
        db.prepare("SELECT * FROM carts WHERE user_id = ?").get(user.id)
      );
      if (existing) {
        db.prepare(`
          UPDATE carts
          SET delivery_address = ?, delivery_lat = ?, delivery_lng = ?, updated_at = ?
          WHERE user_id = ?
        `).run(
          params.delivery_address?.trim() || existing.delivery_address,
          typeof params.delivery_lat === "number"
            ? params.delivery_lat
            : existing.delivery_lat,
          typeof params.delivery_lng === "number"
            ? params.delivery_lng
            : existing.delivery_lng,
          new Date().toISOString(),
          user.id
        );
      }
    }

    const cart = buildCartView(db, user);
    if (!cart.restaurant || cart.items.length === 0 || !cart.eta) {
      throw new CommerceError(
        400,
        "EMPTY_CART",
        "Your cart is empty. Add items before previewing an order."
      );
    }

    if (!cart.restaurant.is_open) {
      throw new CommerceError(
        409,
        "RESTAURANT_CLOSED",
        `${cart.restaurant.name} is currently closed and cannot accept orders.`
      );
    }

    // Re-validate every item in cart against current user diet & allergen rules
    for (const item of cart.items) {
      const safety = validateDishForUser(
        {
          name: item.name,
          veg_type: item.veg_type,
          jain_friendly: item.jain_friendly,
          allergens: item.allergens,
        },
        user
      );
      if (!safety.safe) {
        throw new CommerceError(
          422,
          "DIET_OR_ALLERGEN_VIOLATION",
          `Cart item '${item.name}' violates your dietary/allergen profile: ${safety.safety_reasons.join("; ")}.`
        );
      }
    }

    const now = Date.now();
    const expiresAt = now + CONFIRMATION_TTL_MS;
    const confirmationId = `conf_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
    const cartHash = computeCartHash({
      userId: user.id,
      restaurantId: cart.restaurant.id,
      deliveryAddress: cart.delivery_address,
      items: cart.items.map((i) => ({
        dish_id: i.dish_id,
        quantity: i.quantity,
        unit_price: i.unit_price,
      })),
      totalAmount: cart.pricing.total_amount,
    });

    const requiresHighValue =
      cart.pricing.total_amount > HIGH_VALUE_THRESHOLD;

    db.prepare(`
      INSERT INTO order_confirmations (
        id, user_id, restaurant_id, cart_hash, items_snapshot,
        subtotal, delivery_fee, taxes, total_amount,
        eta_minutes, prep_minutes, travel_minutes, distance_km,
        delivery_address, delivery_lat, delivery_lng,
        requires_high_value_confirm, high_value_confirmed,
        created_at, expires_at, used_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, NULL)
    `).run(
      confirmationId,
      user.id,
      cart.restaurant.id,
      cartHash,
      JSON.stringify(cart.items),
      cart.pricing.subtotal,
      cart.pricing.delivery_fee,
      cart.pricing.taxes,
      cart.pricing.total_amount,
      cart.eta.eta_minutes,
      cart.eta.prep_minutes,
      cart.eta.travel_minutes,
      cart.eta.distance_km,
      cart.delivery_address,
      cart.delivery_lat,
      cart.delivery_lng,
      requiresHighValue ? 1 : 0,
      now,
      expiresAt
    );

    const warnings: string[] = [];
    if (requiresHighValue) {
      warnings.push(
        `High-value order: total ₹${cart.pricing.total_amount} exceeds ₹${HIGH_VALUE_THRESHOLD}. Explicit additional confirmation is required before placing this order.`
      );
    }
    if (user.budget && cart.pricing.total_amount > user.budget) {
      warnings.push(
        `Order total ₹${cart.pricing.total_amount} exceeds your saved budget of ₹${user.budget}.`
      );
    }

    return {
      confirmation_id: confirmationId,
      expires_at: new Date(expiresAt).toISOString(),
      expires_in_seconds: Math.round(CONFIRMATION_TTL_MS / 1000),
      single_use: true,
      cart_hash: cartHash,
      restaurant: cart.restaurant,
      items: cart.items,
      pricing: cart.pricing,
      eta: cart.eta,
      delivery_address: cart.delivery_address,
      delivery_lat: cart.delivery_lat,
      delivery_lng: cart.delivery_lng,
      requires_high_value_confirm: requiresHighValue,
      high_value_threshold: HIGH_VALUE_THRESHOLD,
      warnings,
    };
  });
}

export function placeOrder(
  user: UserProfile,
  params: {
    confirmation_id: string;
    confirm_high_value?: boolean;
  }
): OrderRecord {
  const db = getDb();
  ensureSeeded(db);

  if (!params.confirmation_id?.trim()) {
    throw new CommerceError(
      400,
      "MISSING_CONFIRMATION_ID",
      "A valid single-use confirmation_id from preview_order is required."
    );
  }

  return withImmediateTransaction(db, () => {
    const now = Date.now();
    const conf = toPlain<RawConfirmationRow>(
      db
        .prepare("SELECT * FROM order_confirmations WHERE id = ?")
        .get(params.confirmation_id.trim())
    );

    if (!conf) {
      throw new CommerceError(
        404,
        "CONFIRMATION_NOT_FOUND",
        "Confirmation ID not found."
      );
    }
    if (conf.user_id !== user.id) {
      throw new CommerceError(
        403,
        "FORBIDDEN",
        "This confirmation ID does not belong to the authenticated user."
      );
    }
    if (conf.used_at !== null) {
      throw new CommerceError(
        409,
        "CONFIRMATION_ALREADY_USED",
        "This confirmation ID has already been used. Call preview_order for a new confirmation ID."
      );
    }
    if (conf.expires_at <= now) {
      throw new CommerceError(
        410,
        "CONFIRMATION_EXPIRED",
        "This confirmation ID has expired. Call preview_order for a fresh confirmation ID."
      );
    }

    // Recompute current cart and verify integrity hash
    const currentCart = buildCartView(db, user);
    if (
      !currentCart.restaurant ||
      currentCart.items.length === 0 ||
      !currentCart.eta
    ) {
      throw new CommerceError(
        409,
        "CART_MODIFIED",
        "Your cart is now empty. Add items and preview_order again."
      );
    }

    if (!currentCart.restaurant.is_open) {
      throw new CommerceError(
        409,
        "RESTAURANT_CLOSED",
        `${currentCart.restaurant.name} is currently closed and cannot accept orders.`
      );
    }

    // Backend diet & allergen check
    for (const item of currentCart.items) {
      const safety = validateDishForUser(
        {
          name: item.name,
          veg_type: item.veg_type,
          jain_friendly: item.jain_friendly,
          allergens: item.allergens,
        },
        user
      );
      if (!safety.safe) {
        throw new CommerceError(
          422,
          "DIET_OR_ALLERGEN_VIOLATION",
          `Order blocked: '${item.name}' violates your dietary/allergen rules.`
        );
      }
    }

    const currentHash = computeCartHash({
      userId: user.id,
      restaurantId: currentCart.restaurant.id,
      deliveryAddress: currentCart.delivery_address,
      items: currentCart.items.map((i) => ({
        dish_id: i.dish_id,
        quantity: i.quantity,
        unit_price: i.unit_price,
      })),
      totalAmount: currentCart.pricing.total_amount,
    });

    if (
      currentHash !== conf.cart_hash ||
      currentCart.pricing.total_amount !== conf.total_amount ||
      currentCart.restaurant.id !== conf.restaurant_id
    ) {
      throw new CommerceError(
        409,
        "CART_MODIFIED",
        "Cart contents or totals changed after preview_order. Please call preview_order again before placing the order."
      );
    }

    // ₹2,000 additional confirmation requirement
    if (
      conf.total_amount > HIGH_VALUE_THRESHOLD &&
      params.confirm_high_value !== true
    ) {
      throw new CommerceError(
        428,
        "HIGH_VALUE_CONFIRMATION_REQUIRED",
        `Order total ₹${conf.total_amount} exceeds ₹${HIGH_VALUE_THRESHOLD}. Explicit additional confirmation (confirm_high_value=true) is required.`
      );
    }

    // Atomic single-use update guard
    const consumeRes = db
      .prepare(`
        UPDATE order_confirmations
        SET used_at = ?, high_value_confirmed = ?
        WHERE id = ? AND user_id = ? AND used_at IS NULL AND expires_at > ?
      `)
      .run(
        now,
        conf.total_amount > HIGH_VALUE_THRESHOLD ? 1 : 0,
        conf.id,
        user.id,
        now
      );

    if (consumeRes.changes !== 1) {
      throw new CommerceError(
        409,
        "CONFIRMATION_ALREADY_USED",
        "Confirmation ID could not be consumed (already used or expired)."
      );
    }

    const orderId = `ORD-${crypto.randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase()}`;

    db.prepare(`
      INSERT INTO orders (
        id, user_id, restaurant_id, restaurant_name, confirmation_id,
        status, items_json, subtotal, delivery_fee, taxes, total_amount,
        eta_minutes, prep_minutes, travel_minutes, distance_km,
        delivery_address, delivery_lat, delivery_lng,
        payment_status, placed_at, updated_at, cancelled_at, cancellation_reason
      ) VALUES (?, ?, ?, ?, ?, 'PLACED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PAID', ?, ?, NULL, NULL)
    `).run(
      orderId,
      user.id,
      currentCart.restaurant.id,
      currentCart.restaurant.name,
      conf.id,
      JSON.stringify(currentCart.items),
      currentCart.pricing.subtotal,
      currentCart.pricing.delivery_fee,
      currentCart.pricing.taxes,
      currentCart.pricing.total_amount,
      currentCart.eta.eta_minutes,
      currentCart.eta.prep_minutes,
      currentCart.eta.travel_minutes,
      currentCart.eta.distance_km,
      currentCart.delivery_address,
      currentCart.delivery_lat,
      currentCart.delivery_lng,
      now,
      now
    );

    db.prepare(`
      INSERT INTO order_events (order_id, status, message, timestamp)
      VALUES (?, 'PLACED', ?, ?)
    `).run(
      orderId,
      `Order placed with ${currentCart.restaurant.name}. Total ₹${currentCart.pricing.total_amount}.`,
      now
    );

    // Clear cart after successful order placement
    db.prepare("DELETE FROM cart_items WHERE user_id = ?").run(user.id);
    db.prepare(
      "UPDATE carts SET restaurant_id = NULL, updated_at = ? WHERE user_id = ?"
    ).run(new Date(now).toISOString(), user.id);

    return hydrateOrder(db, orderId)!;
  });
}

const LIFECYCLE_STAGES: Array<{
  status: Exclude<OrderStatus, "CANCELLED">;
  elapsedMs: number;
  message: string;
}> = [
  {
    status: "PLACED",
    elapsedMs: 0,
    message: "Order placed and sent to restaurant.",
  },
  {
    status: "CONFIRMED",
    elapsedMs: 10_000,
    message: "Restaurant accepted your order.",
  },
  {
    status: "PREPARING",
    elapsedMs: 25_000,
    message: "Kitchen is freshly preparing your dishes.",
  },
  {
    status: "OUT_FOR_DELIVERY",
    elapsedMs: 45_000,
    message: "Delivery partner picked up your order and is on the way.",
  },
  {
    status: "DELIVERED",
    elapsedMs: 75_000,
    message: "Order delivered! Enjoy your meal.",
  },
];

function syncOrderLifecycle(db: DatabaseSync, orderRow: RawOrderRow): void {
  if (orderRow.status === "CANCELLED" || orderRow.status === "DELIVERED") {
    return;
  }

  const now = Date.now();
  const elapsed = Math.max(0, now - orderRow.placed_at);
  const currentIdx = LIFECYCLE_STAGES.findIndex(
    (s) => s.status === orderRow.status
  );

  let targetIdx = currentIdx;
  for (let i = 0; i < LIFECYCLE_STAGES.length; i++) {
    if (elapsed >= LIFECYCLE_STAGES[i].elapsedMs && i > targetIdx) {
      targetIdx = i;
    }
  }

  if (targetIdx <= currentIdx) return;

  for (let i = currentIdx + 1; i <= targetIdx; i++) {
    const stage = LIFECYCLE_STAGES[i];
    const eventTime = Math.min(now, orderRow.placed_at + stage.elapsedMs);
    db.prepare(`
      INSERT INTO order_events (order_id, status, message, timestamp)
      VALUES (?, ?, ?, ?)
    `).run(orderRow.id, stage.status, stage.message, eventTime);
  }

  const finalStatus = LIFECYCLE_STAGES[targetIdx].status;
  db.prepare(`
    UPDATE orders SET status = ?, updated_at = ? WHERE id = ?
  `).run(finalStatus, now, orderRow.id);
}

function hydrateOrder(db: DatabaseSync, orderId: string): OrderRecord | null {
  const row = toPlain<RawOrderRow>(
    db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId)
  );
  if (!row) return null;

  syncOrderLifecycle(db, row);

  const refreshed = toPlain<RawOrderRow>(
    db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId)
  )!;
  const eventRows = toPlainList<RawOrderEventRow>(
    db
      .prepare(
        "SELECT * FROM order_events WHERE order_id = ? ORDER BY timestamp ASC, id ASC"
      )
      .all(orderId)
  );

  return {
    id: refreshed.id,
    user_id: refreshed.user_id,
    restaurant_id: refreshed.restaurant_id,
    restaurant_name: refreshed.restaurant_name,
    confirmation_id: refreshed.confirmation_id,
    status: refreshed.status,
    items: JSON.parse(refreshed.items_json || "[]") as CartItemDetail[],
    pricing: {
      subtotal: refreshed.subtotal,
      delivery_fee: refreshed.delivery_fee,
      taxes: refreshed.taxes,
      total_amount: refreshed.total_amount,
    },
    eta_minutes: refreshed.eta_minutes,
    prep_minutes: refreshed.prep_minutes,
    travel_minutes: refreshed.travel_minutes,
    distance_km: refreshed.distance_km,
    delivery_address: refreshed.delivery_address,
    delivery_lat: refreshed.delivery_lat,
    delivery_lng: refreshed.delivery_lng,
    payment_status: refreshed.payment_status,
    placed_at: new Date(refreshed.placed_at).toISOString(),
    updated_at: new Date(refreshed.updated_at).toISOString(),
    cancelled_at: refreshed.cancelled_at
      ? new Date(refreshed.cancelled_at).toISOString()
      : null,
    cancellation_reason: refreshed.cancellation_reason,
    events: eventRows.map((e) => ({
      status: e.status,
      message: e.message,
      timestamp: new Date(e.timestamp).toISOString(),
    })),
  };
}

export function trackOrder(
  user: UserProfile,
  params: { order_id?: string }
): OrderRecord {
  const db = getDb();
  ensureSeeded(db);

  let targetId = params.order_id?.trim();
  if (!targetId) {
    const latest = toPlain<{ id: string }>(
      db
        .prepare(
          "SELECT id FROM orders WHERE user_id = ? ORDER BY placed_at DESC LIMIT 1"
        )
        .get(user.id)
    );
    if (!latest) {
      throw new CommerceError(404, "ORDER_NOT_FOUND", "No orders found for user.");
    }
    targetId = latest.id;
  }

  const order = withImmediateTransaction(db, () => hydrateOrder(db, targetId!));
  if (!order) {
    throw new CommerceError(
      404,
      "ORDER_NOT_FOUND",
      `Order '${targetId}' not found.`
    );
  }
  if (order.user_id !== user.id) {
    throw new CommerceError(
      403,
      "FORBIDDEN",
      "You do not have permission to view this order."
    );
  }
  return order;
}

export function listOrders(user: UserProfile): OrderRecord[] {
  const db = getDb();
  ensureSeeded(db);

  const ids = toPlainList<{ id: string }>(
    db
      .prepare(
        "SELECT id FROM orders WHERE user_id = ? ORDER BY placed_at DESC LIMIT 25"
      )
      .all(user.id)
  );
  return withImmediateTransaction(db, () =>
    ids.map((r) => hydrateOrder(db, r.id)!).filter(Boolean)
  );
}

export function advanceOrderLifecycle(
  user: UserProfile,
  orderId: string
): OrderRecord {
  const db = getDb();
  ensureSeeded(db);

  return withImmediateTransaction(db, () => {
    const existing = toPlain<RawOrderRow>(
      db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId.trim())
    );
    if (!existing) {
      throw new CommerceError(404, "ORDER_NOT_FOUND", `Order '${orderId}' not found.`);
    }
    if (existing.user_id !== user.id) {
      throw new CommerceError(403, "FORBIDDEN", "Access denied to this order.");
    }

    syncOrderLifecycle(db, existing);
    const refreshed = toPlain<RawOrderRow>(
      db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId.trim())
    )!;

    if (refreshed.status === "CANCELLED" || refreshed.status === "DELIVERED") {
      return hydrateOrder(db, refreshed.id)!;
    }

    const idx = LIFECYCLE_STAGES.findIndex((s) => s.status === refreshed.status);
    const nextStage = LIFECYCLE_STAGES[idx + 1];
    if (nextStage) {
      const now = Date.now();
      db.prepare("UPDATE orders SET status = ?, updated_at = ? WHERE id = ?").run(
        nextStage.status,
        now,
        refreshed.id
      );
      db.prepare(
        "INSERT INTO order_events (order_id, status, message, timestamp) VALUES (?, ?, ?, ?)"
      ).run(refreshed.id, nextStage.status, nextStage.message, now);
    }

    return hydrateOrder(db, refreshed.id)!;
  });
}

export function cancelOrder(
  user: UserProfile,
  params: { order_id: string; reason?: string }
): OrderRecord {
  const db = getDb();
  ensureSeeded(db);

  if (!params.order_id?.trim()) {
    throw new CommerceError(400, "MISSING_ORDER_ID", "order_id is required.");
  }

  return withImmediateTransaction(db, () => {
    const existing = toPlain<RawOrderRow>(
      db.prepare("SELECT * FROM orders WHERE id = ?").get(params.order_id.trim())
    );
    if (!existing) {
      throw new CommerceError(
        404,
        "ORDER_NOT_FOUND",
        `Order '${params.order_id}' not found.`
      );
    }
    if (existing.user_id !== user.id) {
      throw new CommerceError(
        403,
        "FORBIDDEN",
        "You do not have permission to cancel this order."
      );
    }

    syncOrderLifecycle(db, existing);
    const current = toPlain<RawOrderRow>(
      db.prepare("SELECT * FROM orders WHERE id = ?").get(params.order_id.trim())
    )!;

    if (current.status === "CANCELLED") {
      throw new CommerceError(
        409,
        "ALREADY_CANCELLED",
        "Order is already cancelled."
      );
    }
    if (
      current.status === "OUT_FOR_DELIVERY" ||
      current.status === "DELIVERED"
    ) {
      throw new CommerceError(
        409,
        "CANNOT_CANCEL_IN_CURRENT_STATE",
        `Cannot cancel order in '${current.status}' status.`
      );
    }

    const now = Date.now();
    const reason = params.reason?.trim() || "Cancelled by customer";
    db.prepare(`
      UPDATE orders
      SET status = 'CANCELLED', payment_status = 'REFUNDED', updated_at = ?, cancelled_at = ?, cancellation_reason = ?
      WHERE id = ?
    `).run(now, now, reason, current.id);

    db.prepare(`
      INSERT INTO order_events (order_id, status, message, timestamp)
      VALUES (?, 'CANCELLED', ?, ?)
    `).run(current.id, `Order cancelled: ${reason}. Refund initiated.`, now);

    return hydrateOrder(db, current.id)!;
  });
}
