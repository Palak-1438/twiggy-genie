import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { withImmediateTransaction } from "./db";
import { getCityDefaults } from "./geo";
import { hashPassword } from "./security";

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export interface DemoUserSeed {
  id: string;
  name: string;
  email: string;
  password: string;
  diet: "veg" | "egg" | "nonveg" | "jain";
  allergens: string[];
  city: string;
  budget: number | null;
}

export const DEMO_USERS: DemoUserSeed[] = [
  {
    id: "user_demo_blr_veg",
    name: "Aarav (Bengaluru Veg)",
    email: "aarav@twiggy.local",
    password: "password123",
    diet: "veg",
    allergens: ["peanut"],
    city: "Bengaluru",
    budget: 350,
  },
  {
    id: "user_demo_bom_jain",
    name: "Meera (Mumbai Jain)",
    email: "meera@twiggy.local",
    password: "password123",
    diet: "jain",
    allergens: ["gluten"],
    city: "Mumbai",
    budget: 500,
  },
  {
    id: "user_demo_maa_nonveg",
    name: "Karthik (Chennai Non-Veg)",
    email: "karthik@twiggy.local",
    password: "password123",
    diet: "nonveg",
    allergens: ["shellfish"],
    city: "Chennai",
    budget: 600,
  },
  {
    id: "user_demo_del_dairyfree",
    name: "Neha (Delhi Dairy-Free)",
    email: "neha@twiggy.local",
    password: "password123",
    diet: "veg",
    allergens: ["dairy"],
    city: "Delhi",
    budget: 400,
  },
];

let seededInProcess = false;

export function seedDatabase(
  db: DatabaseSync,
  options?: { force?: boolean }
): { restaurants: number; dishes: number; demoUsers: number } {
  const force = options?.force ?? false;

  const restCountRow = db
    .prepare("SELECT COUNT(*) as cnt FROM restaurants")
    .get() as { cnt: number };
  const dishCountRow = db
    .prepare("SELECT COUNT(*) as cnt FROM dishes")
    .get() as { cnt: number };

  const needsSeed =
    force || restCountRow.cnt < 120 || dishCountRow.cnt < 3000;

  if (!needsSeed) {
    seededInProcess = true;
    return {
      restaurants: restCountRow.cnt,
      dishes: dishCountRow.cnt,
      demoUsers: DEMO_USERS.length,
    };
  }

  const seedDir = path.resolve(process.cwd(), "data/seed");
  const restaurantsRaw = JSON.parse(
    fs.readFileSync(path.join(seedDir, "restaurants.json"), "utf8")
  ) as RawRestaurant[];
  const dishesRaw = JSON.parse(
    fs.readFileSync(path.join(seedDir, "dishes.json"), "utf8")
  ) as RawDish[];

  withImmediateTransaction(db, () => {
    const upsertRestaurant = db.prepare(`
      INSERT INTO restaurants (id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        city = excluded.city,
        cuisine = excluded.cuisine,
        description = excluded.description,
        lat = excluded.lat,
        lng = excluded.lng,
        rating = excluded.rating,
        open_hours = excluded.open_hours,
        is_open = excluded.is_open,
        price_band = excluded.price_band
    `);

    for (const r of restaurantsRaw) {
      upsertRestaurant.run(
        r.id,
        r.name,
        r.city,
        r.cuisine,
        r.description,
        r.lat,
        r.lng,
        r.rating,
        r.open_hours,
        r.is_open ? 1 : 0,
        r.price_band
      );
    }

    const upsertDish = db.prepare(`
      INSERT INTO dishes (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        restaurant_id = excluded.restaurant_id,
        name = excluded.name,
        veg_type = excluded.veg_type,
        jain_friendly = excluded.jain_friendly,
        spice_level = excluded.spice_level,
        allergens = excluded.allergens,
        price = excluded.price,
        prep_minutes = excluded.prep_minutes,
        rating = excluded.rating
    `);

    for (const d of dishesRaw) {
      upsertDish.run(
        d.id,
        d.restaurant_id,
        d.name,
        d.veg_type,
        d.jain_friendly ? 1 : 0,
        d.spice_level,
        JSON.stringify(d.allergens ?? []),
        d.price,
        d.prep_minutes,
        d.rating
      );
    }

    const upsertUser = db.prepare(`
      INSERT INTO users (id, name, email, password_hash, diet, allergens, city, address, lat, lng, budget, is_eval, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
      ON CONFLICT(id) DO NOTHING
    `);

    const now = new Date().toISOString();
    for (const u of DEMO_USERS) {
      const defaults = getCityDefaults(u.city);
      upsertUser.run(
        u.id,
        u.name,
        u.email,
        hashPassword(u.password),
        u.diet,
        JSON.stringify(u.allergens),
        defaults.city,
        defaults.defaultAddress,
        defaults.lat,
        defaults.lng,
        u.budget,
        now
      );
    }
  });

  seededInProcess = true;
  return {
    restaurants: restaurantsRaw.length,
    dishes: dishesRaw.length,
    demoUsers: DEMO_USERS.length,
  };
}

export function ensureSeeded(db: DatabaseSync): void {
  if (seededInProcess) return;
  seedDatabase(db, { force: false });
}
