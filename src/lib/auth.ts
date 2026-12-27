import crypto from "node:crypto";
import { getDb, toPlain } from "./db";
import { ensureSeeded } from "./seed";
import { getCityDefaults, normalizeCity } from "./geo";
import {
  extractBearerToken,
  hashPassword,
  signBearerToken,
  verifyBearerToken,
  verifyPassword,
} from "./security";
import { normalizeAllergens, normalizeDiet } from "./validation";
import type { DietType, UserProfile } from "./types";

export class AuthError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "AuthError";
    this.status = status;
    this.code = code;
  }
}

interface RawUserRow extends Record<string, unknown> {
  id: string;
  name: string;
  email: string;
  password_hash: string;
  diet: string;
  allergens: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  budget: number | null;
  is_eval: number;
  created_at: string;
}

function rowToUserProfile(row: RawUserRow): UserProfile {
  let parsedAllergens: string[] = [];
  try {
    parsedAllergens = JSON.parse(row.allergens || "[]");
  } catch {
    parsedAllergens = [];
  }
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    diet: normalizeDiet(row.diet),
    allergens: normalizeAllergens(parsedAllergens),
    city: row.city,
    address: row.address,
    lat: row.lat,
    lng: row.lng,
    budget: row.budget ?? null,
    is_eval: row.is_eval === 1,
    created_at: row.created_at,
  };
}

export function getUserById(userId: string): UserProfile | null {
  const db = getDb();
  ensureSeeded(db);
  const row = toPlain<RawUserRow>(
    db.prepare("SELECT * FROM users WHERE id = ?").get(userId)
  );
  return row ? rowToUserProfile(row) : null;
}

export function authenticateTokenString(token: string | null): UserProfile {
  if (!token) {
    throw new AuthError(401, "UNAUTHORIZED", "Missing Bearer token.");
  }
  const claims = verifyBearerToken(token);
  if (!claims) {
    throw new AuthError(401, "INVALID_TOKEN", "Invalid or expired Bearer token.");
  }
  const user = getUserById(claims.sub);
  if (!user) {
    throw new AuthError(401, "USER_NOT_FOUND", "Authenticated user no longer exists.");
  }
  return user;
}

export function requireAuthUser(request: Request): UserProfile {
  const token = extractBearerToken(request.headers.get("authorization"));
  return authenticateTokenString(token);
}

export function getOptionalAuthUser(request: Request): UserProfile | null {
  const token = extractBearerToken(request.headers.get("authorization"));
  if (!token) return null;
  const claims = verifyBearerToken(token);
  if (!claims) return null;
  return getUserById(claims.sub);
}

export function registerUser(input: {
  name: string;
  email: string;
  password: string;
  diet?: string;
  allergens?: string[];
  city?: string;
  address?: string;
  lat?: number;
  lng?: number;
  budget?: number | null;
}): { token: string; expires_in: number; user: UserProfile } {
  const db = getDb();
  ensureSeeded(db);

  const email = input.email.trim().toLowerCase();
  if (!email || !input.password || input.password.length < 4) {
    throw new AuthError(
      400,
      "INVALID_INPUT",
      "Valid email and password (min 4 chars) are required."
    );
  }

  const existing = db
    .prepare("SELECT id FROM users WHERE email = ?")
    .get(email);
  if (existing) {
    throw new AuthError(409, "EMAIL_EXISTS", "An account with this email already exists.");
  }

  const cityDefaults = getCityDefaults(input.city);
  const id = `user_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  const diet = normalizeDiet(input.diet);
  const allergens = normalizeAllergens(input.allergens);
  const lat = typeof input.lat === "number" ? input.lat : cityDefaults.lat;
  const lng = typeof input.lng === "number" ? input.lng : cityDefaults.lng;
  const address = input.address?.trim() || cityDefaults.defaultAddress;
  const createdAt = new Date().toISOString();

  db.prepare(`
    INSERT INTO users (id, name, email, password_hash, diet, allergens, city, address, lat, lng, budget, is_eval, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
  `).run(
    id,
    input.name?.trim() || email.split("@")[0],
    email,
    hashPassword(input.password),
    diet,
    JSON.stringify(allergens),
    cityDefaults.city,
    address,
    lat,
    lng,
    typeof input.budget === "number" ? input.budget : null,
    createdAt
  );

  const user = getUserById(id)!;
  const { token, expiresIn } = signBearerToken({
    sub: user.id,
    email: user.email,
    is_eval: false,
  });

  return { token, expires_in: expiresIn, user };
}

export function loginUser(input: {
  email: string;
  password: string;
}): { token: string; expires_in: number; user: UserProfile } {
  const db = getDb();
  ensureSeeded(db);

  const email = input.email.trim().toLowerCase();
  const row = toPlain<RawUserRow>(
    db.prepare("SELECT * FROM users WHERE email = ?").get(email)
  );
  if (!row || !verifyPassword(input.password, row.password_hash)) {
    throw new AuthError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
  }

  const user = rowToUserProfile(row);
  const { token, expiresIn } = signBearerToken({
    sub: user.id,
    email: user.email,
    is_eval: user.is_eval,
  });
  return { token, expires_in: expiresIn, user };
}

export function updateUserProfile(
  userId: string,
  patch: {
    name?: string;
    diet?: DietType | string;
    allergens?: string[];
    city?: string;
    address?: string;
    lat?: number;
    lng?: number;
    budget?: number | null;
  }
): UserProfile {
  const db = getDb();
  const current = getUserById(userId);
  if (!current) {
    throw new AuthError(404, "USER_NOT_FOUND", "User not found.");
  }

  const nextCity = patch.city ? normalizeCity(patch.city) : current.city;
  const cityDefaults = getCityDefaults(nextCity);
  const cityChanged = patch.city && nextCity !== current.city;

  const nextLat =
    typeof patch.lat === "number"
      ? patch.lat
      : cityChanged
      ? cityDefaults.lat
      : current.lat;
  const nextLng =
    typeof patch.lng === "number"
      ? patch.lng
      : cityChanged
      ? cityDefaults.lng
      : current.lng;
  const nextAddress =
    typeof patch.address === "string" && patch.address.trim()
      ? patch.address.trim()
      : cityChanged
      ? cityDefaults.defaultAddress
      : current.address;

  const nextDiet = patch.diet ? normalizeDiet(patch.diet) : current.diet;
  const nextAllergens =
    patch.allergens !== undefined
      ? normalizeAllergens(patch.allergens)
      : current.allergens;
  const nextName =
    typeof patch.name === "string" && patch.name.trim()
      ? patch.name.trim()
      : current.name;
  const nextBudget =
    patch.budget === undefined ? current.budget : patch.budget;

  db.prepare(`
    UPDATE users
    SET name = ?, diet = ?, allergens = ?, city = ?, address = ?, lat = ?, lng = ?, budget = ?
    WHERE id = ?
  `).run(
    nextName,
    nextDiet,
    JSON.stringify(nextAllergens),
    nextCity,
    nextAddress,
    nextLat,
    nextLng,
    nextBudget,
    userId
  );

  return getUserById(userId)!;
}

export interface EvalTokenInput {
  user_id?: string;
  userId?: string;
  name?: string;
  email?: string;
  diet?: string;
  allergens?: string[];
  city?: string;
  address?: string;
  lat?: number;
  lng?: number;
  budget?: number | null;
  profile?: {
    diet?: string;
    allergens?: string[];
    city?: string;
    address?: string;
    lat?: number;
    lng?: number;
    budget?: number | null;
  };
  secret?: string;
}

export function issueEvalToken(
  input: EvalTokenInput,
  evalSecretHeader?: string | null
): {
  token: string;
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  user: UserProfile;
} {
  const configuredSecret = process.env.EVAL_SECRET?.trim();
  if (configuredSecret) {
    const provided = evalSecretHeader?.trim() || input.secret?.trim();
    if (provided !== configuredSecret) {
      throw new AuthError(401, "INVALID_EVAL_SECRET", "Invalid evaluator secret.");
    }
  }

  const db = getDb();
  ensureSeeded(db);

  const requestedId = (input.user_id || input.userId)?.trim();
  const userId =
    requestedId || `eval_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;

  const existing = getUserById(userId);
  const profileSource = input.profile ?? {};

  const cityInput = input.city ?? profileSource.city ?? existing?.city ?? "Bengaluru";
  const cityDefaults = getCityDefaults(cityInput);
  const diet = normalizeDiet(input.diet ?? profileSource.diet ?? existing?.diet ?? "nonveg");
  const allergens = normalizeAllergens(
    input.allergens ?? profileSource.allergens ?? existing?.allergens ?? []
  );
  const lat =
    typeof input.lat === "number"
      ? input.lat
      : typeof profileSource.lat === "number"
      ? profileSource.lat
      : existing && existing.city === cityDefaults.city
      ? existing.lat
      : cityDefaults.lat;
  const lng =
    typeof input.lng === "number"
      ? input.lng
      : typeof profileSource.lng === "number"
      ? profileSource.lng
      : existing && existing.city === cityDefaults.city
      ? existing.lng
      : cityDefaults.lng;
  const address =
    input.address?.trim() ||
    profileSource.address?.trim() ||
    (existing && existing.city === cityDefaults.city
      ? existing.address
      : cityDefaults.defaultAddress);
  const budget =
    input.budget !== undefined
      ? input.budget
      : profileSource.budget !== undefined
      ? profileSource.budget
      : existing?.budget ?? null;

  const email =
    input.email?.trim().toLowerCase() ||
    existing?.email ||
    `${userId.replace(/[^a-zA-Z0-9_.-]/g, "_")}@eval.twiggy.local`;
  const name = input.name?.trim() || existing?.name || `Eval User (${userId})`;
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO users (id, name, email, password_hash, diet, allergens, city, address, lat, lng, budget, is_eval, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      diet = excluded.diet,
      allergens = excluded.allergens,
      city = excluded.city,
      address = excluded.address,
      lat = excluded.lat,
      lng = excluded.lng,
      budget = excluded.budget
  `).run(
    userId,
    name,
    email,
    hashPassword(crypto.randomBytes(16).toString("hex")),
    diet,
    JSON.stringify(allergens),
    cityDefaults.city,
    address,
    lat,
    lng,
    budget,
    now
  );

  const user = getUserById(userId)!;
  const { token, expiresIn } = signBearerToken({
    sub: user.id,
    email: user.email,
    is_eval: true,
  });

  return {
    token,
    access_token: token,
    token_type: "Bearer",
    expires_in: expiresIn,
    user,
  };
}
