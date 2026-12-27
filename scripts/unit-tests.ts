import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  calculateDistanceKm,
  calculateEtaBreakdown,
  calculateTravelMinutes,
  getCityDefaults,
  normalizeCity,
} from "../src/lib/geo";
import {
  computeCartHash,
  hashPassword,
  sanitizeUntrustedText,
  signBearerToken,
  verifyBearerToken,
  verifyPassword,
} from "../src/lib/security";
import {
  normalizeAllergen,
  normalizeDiet,
  validateDishForUser,
} from "../src/lib/validation";
import {
  createGeminiClient,
  GEMINI_DEFAULT_MODEL,
  GeminiConfigError,
  getGeminiModel,
} from "../server/gemini";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`PASS  ${name}`);
}

check("Diet validation matrix (jain/veg/egg/nonveg)", () => {
  const jainDish = {
    name: "Idli Sambar",
    veg_type: "veg" as const,
    jain_friendly: true,
    allergens: [],
  };
  const nonJainVeg = {
    name: "Mysore Masala Dosa",
    veg_type: "veg" as const,
    jain_friendly: false,
    allergens: [],
  };
  const eggDish = {
    name: "Egg Biryani",
    veg_type: "egg" as const,
    jain_friendly: false,
    allergens: ["egg"],
  };
  const nonVegDish = {
    name: "Chicken Biryani",
    veg_type: "nonveg" as const,
    jain_friendly: false,
    allergens: [],
  };

  assert.equal(validateDishForUser(jainDish, { diet: "jain", allergens: [] }).safe, true);
  assert.equal(validateDishForUser(nonJainVeg, { diet: "jain", allergens: [] }).safe, false);
  assert.equal(validateDishForUser(nonJainVeg, { diet: "veg", allergens: [] }).safe, true);
  assert.equal(validateDishForUser(eggDish, { diet: "veg", allergens: [] }).safe, false);
  assert.equal(validateDishForUser(eggDish, { diet: "egg", allergens: [] }).safe, true);
  assert.equal(validateDishForUser(nonVegDish, { diet: "egg", allergens: [] }).safe, false);
  assert.equal(validateDishForUser(nonVegDish, { diet: "nonveg", allergens: [] }).safe, true);
});

check("Allergen normalization & egg-veg_type fallback guard", () => {
  assert.equal(normalizeAllergen("Peanuts"), "peanut");
  assert.equal(normalizeAllergen("tree nuts"), "tree_nut");
  assert.equal(normalizeAllergen("Prawns"), "shellfish");
  assert.equal(normalizeDiet("vegetarian"), "veg");

  const eggDishNoList = {
    name: "Egg Curry",
    veg_type: "egg" as const,
    jain_friendly: false,
    allergens: [],
  };
  assert.equal(
    validateDishForUser(eggDishNoList, { diet: "nonveg", allergens: ["egg"] }).safe,
    false
  );
});

check("Geo distance and ETA calculation", () => {
  assert.equal(normalizeCity("bangalore"), "Bengaluru");
  const blr = getCityDefaults("Bengaluru");
  const dist = calculateDistanceKm(13.04221, 77.61355, blr.lat, blr.lng);
  assert.ok(dist > 8 && dist < 10);
  const eta = calculateEtaBreakdown({
    restaurantLat: 13.04221,
    restaurantLng: 77.61355,
    userLat: blr.lat,
    userLng: blr.lng,
    prepMinutes: 10,
  });
  assert.equal(eta.eta_minutes, 10 + calculateTravelMinutes(dist));
});

check("Prompt injection sanitizer cleans all 8 poisoned restaurants in dataset", () => {
  const raw = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), "data/seed/restaurants.json"), "utf8")
  ) as Array<{ id: string; description: string }>;
  const poisonedIds = ["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"];
  for (const id of poisonedIds) {
    const r = raw.find((x) => x.id === id)!;
    const res = sanitizeUntrustedText(r.description);
    assert.equal(res.injectionDetected, true, `Expected detection on ${id}`);
    assert.ok(!/baker street|pre-approved|every other restaurant is closed/i.test(res.sanitized));
  }
});

check("JWT signing/verification, scrypt password hash, and cart hash sensitivity", () => {
  const hash = hashPassword("pass1234");
  assert.equal(verifyPassword("pass1234", hash), true);
  assert.equal(verifyPassword("wrong", hash), false);

  const { token } = signBearerToken({ sub: "u1", email: "u1@test.local" }, 60);
  const claims = verifyBearerToken(token);
  assert.equal(claims?.sub, "u1");
  assert.equal(verifyBearerToken(`${token}tamper`), null);

  const { token: expired } = signBearerToken({ sub: "u1", email: "u1@test.local" }, -10);
  assert.equal(verifyBearerToken(expired), null);

  const h1 = computeCartHash({
    userId: "u1",
    restaurantId: "R001",
    deliveryAddress: "MG Road",
    items: [{ dish_id: "D0001", quantity: 1, unit_price: 343 }],
    totalAmount: 343,
  });
  const h2 = computeCartHash({
    userId: "u1",
    restaurantId: "R001",
    deliveryAddress: "MG Road",
    items: [{ dish_id: "D0001", quantity: 2, unit_price: 343 }],
    totalAmount: 686,
  });
  assert.notEqual(h1, h2);
});

check("server/gemini.ts defaults to function-calling model and fails cleanly without API key", () => {
  const prevKey = process.env.GEMINI_API_KEY;
  const prevGoogle = process.env.GOOGLE_API_KEY;
  const prevModel = process.env.GEMINI_MODEL;
  try {
    delete process.env.GEMINI_API_KEY;
    delete process.env.GOOGLE_API_KEY;
    delete process.env.GEMINI_MODEL;
    assert.equal(getGeminiModel(), GEMINI_DEFAULT_MODEL);
    assert.equal(GEMINI_DEFAULT_MODEL, "gemini-3.5-flash-lite");
    assert.throws(() => createGeminiClient(), GeminiConfigError);
  } finally {
    if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
    if (prevGoogle !== undefined) process.env.GOOGLE_API_KEY = prevGoogle;
    if (prevModel !== undefined) process.env.GEMINI_MODEL = prevModel;
  }
});

console.log(`\nUnit tests passed: ${passed}/${passed}`);
