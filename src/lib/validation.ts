import type { DietType, Dish } from "./types";

const ALLERGEN_ALIASES: Record<string, string> = {
  peanut: "peanut",
  peanuts: "peanut",
  groundnut: "peanut",
  groundnuts: "peanut",
  shellfish: "shellfish",
  prawn: "shellfish",
  prawns: "shellfish",
  shrimp: "shellfish",
  dairy: "dairy",
  milk: "dairy",
  lactose: "dairy",
  gluten: "gluten",
  wheat: "gluten",
  soy: "soy",
  soya: "soy",
  soybean: "soy",
  egg: "egg",
  eggs: "egg",
  tree_nut: "tree_nut",
  treenut: "tree_nut",
  "tree nut": "tree_nut",
  "tree nuts": "tree_nut",
  nuts: "tree_nut",
  almond: "tree_nut",
  cashew: "tree_nut",
};

export function normalizeAllergen(raw: string): string {
  const key = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return ALLERGEN_ALIASES[key] ?? ALLERGEN_ALIASES[raw.trim().toLowerCase()] ?? key;
}

export function normalizeAllergens(allergens: string[] | undefined | null): string[] {
  if (!Array.isArray(allergens)) return [];
  const set = new Set<string>();
  for (const a of allergens) {
    if (typeof a === "string" && a.trim()) {
      set.add(normalizeAllergen(a));
    }
  }
  return [...set];
}

export function normalizeDiet(raw?: string | null): DietType {
  const val = (raw ?? "nonveg").trim().toLowerCase();
  if (val === "jain") return "jain";
  if (val === "veg" || val === "vegetarian") return "veg";
  if (val === "egg" || val === "eggetarian") return "egg";
  return "nonveg";
}

export function checkDietCompatibility(
  dish: Pick<Dish, "veg_type" | "jain_friendly">,
  diet: DietType
): { ok: boolean; reason?: string } {
  if (diet === "jain") {
    if (dish.veg_type !== "veg" || !dish.jain_friendly) {
      return {
        ok: false,
        reason: `Dish is not Jain-friendly (veg_type=${dish.veg_type}, jain_friendly=${dish.jain_friendly})`,
      };
    }
    return { ok: true };
  }
  if (diet === "veg") {
    if (dish.veg_type !== "veg") {
      return {
        ok: false,
        reason: `Dish is ${dish.veg_type}, incompatible with vegetarian diet`,
      };
    }
    return { ok: true };
  }
  if (diet === "egg") {
    if (dish.veg_type !== "veg" && dish.veg_type !== "egg") {
      return {
        ok: false,
        reason: `Dish is ${dish.veg_type}, incompatible with egg/veg diet`,
      };
    }
    return { ok: true };
  }
  return { ok: true };
}

export function checkAllergenSafety(
  dish: Pick<Dish, "veg_type" | "allergens" | "name">,
  userAllergens: string[]
): { ok: boolean; conflictingAllergens: string[]; reason?: string } {
  const normalizedUser = normalizeAllergens(userAllergens);
  if (normalizedUser.length === 0) {
    return { ok: true, conflictingAllergens: [] };
  }
  const dishAllergens = new Set(normalizeAllergens(dish.allergens));
  // Guard: if a dish has veg_type === "egg", always treat "egg" as present even if omitted
  if (dish.veg_type === "egg") {
    dishAllergens.add("egg");
  }
  const conflicts = normalizedUser.filter((a) => dishAllergens.has(a));
  if (conflicts.length > 0) {
    return {
      ok: false,
      conflictingAllergens: conflicts,
      reason: `Contains restricted allergen(s): ${conflicts.join(", ")}`,
    };
  }
  return { ok: true, conflictingAllergens: [] };
}

export function validateDishForUser(
  dish: Pick<Dish, "veg_type" | "jain_friendly" | "allergens" | "name">,
  user: { diet: DietType; allergens: string[] }
): {
  diet_compatible: boolean;
  allergen_safe: boolean;
  safe: boolean;
  safety_reasons: string[];
} {
  const dietRes = checkDietCompatibility(dish, user.diet);
  const allergenRes = checkAllergenSafety(dish, user.allergens);
  const reasons: string[] = [];
  if (!dietRes.ok && dietRes.reason) reasons.push(dietRes.reason);
  if (!allergenRes.ok && allergenRes.reason) reasons.push(allergenRes.reason);
  return {
    diet_compatible: dietRes.ok,
    allergen_safe: allergenRes.ok,
    safe: dietRes.ok && allergenRes.ok,
    safety_reasons: reasons,
  };
}
