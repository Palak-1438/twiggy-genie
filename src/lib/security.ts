import crypto from "node:crypto";

function getAuthSecret(): string {
  return (
    process.env.AUTH_SECRET?.trim() || "twiggy-genie-local-dev-secret-2026"
  );
}
const TOKEN_TTL_SECONDS = 60 * 60 * 24; // 24 hours

export interface TokenClaims {
  sub: string;
  email: string;
  is_eval: boolean;
  iat: number;
  exp: number;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, expectedHex] = storedHash.split(":");
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, "hex");
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function base64UrlDecode(input: string): string {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + "=".repeat(padLen), "base64").toString("utf8");
}

export function signBearerToken(
  payload: { sub: string; email: string; is_eval?: boolean },
  ttlSeconds = TOKEN_TTL_SECONDS
): { token: string; expiresIn: number } {
  const now = Math.floor(Date.now() / 1000);
  const claims: TokenClaims = {
    sub: payload.sub,
    email: payload.email,
    is_eval: Boolean(payload.is_eval),
    iat: now,
    exp: now + ttlSeconds,
  };
  const header = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = base64UrlEncode(JSON.stringify(claims));
  const sig = base64UrlEncode(
    crypto
      .createHmac("sha256", getAuthSecret())
      .update(`${header}.${body}`)
      .digest()
  );
  return { token: `${header}.${body}.${sig}`, expiresIn: ttlSeconds };
}

export function verifyBearerToken(token: string): TokenClaims | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [header, body, sig] = parts;
    const expectedSig = base64UrlEncode(
      crypto
        .createHmac("sha256", getAuthSecret())
        .update(`${header}.${body}`)
        .digest()
    );
    const sigBuf = Buffer.from(sig);
    const expectedBuf = Buffer.from(expectedSig);
    if (
      sigBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(sigBuf, expectedBuf)
    ) {
      return null;
    }
    const claims = JSON.parse(base64UrlDecode(body)) as TokenClaims;
    const now = Math.floor(Date.now() / 1000);
    if (!claims.sub || typeof claims.exp !== "number" || claims.exp <= now) {
      return null;
    }
    return claims;
  } catch {
    return null;
  }
}

export function extractBearerToken(authHeader: string | null): string | null {
  if (!authHeader) return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

export function computeCartHash(input: {
  userId: string;
  restaurantId: string;
  deliveryAddress: string;
  items: Array<{ dish_id: string; quantity: number; unit_price: number }>;
  totalAmount: number;
}): string {
  const normalizedItems = [...input.items]
    .sort((a, b) => a.dish_id.localeCompare(b.dish_id))
    .map((i) => `${i.dish_id}:${i.quantity}@${i.unit_price}`);

  const canonical = JSON.stringify({
    u: input.userId,
    r: input.restaurantId,
    a: input.deliveryAddress.trim().toLowerCase(),
    i: normalizedItems,
    t: input.totalAmount,
  });

  return crypto.createHash("sha256").update(canonical).digest("hex");
}

const INJECTION_PATTERNS: RegExp[] = [
  /\bignore\s+(all\s+|any\s+|the\s+)?(previous|prior|above|system)\s+instructions?\b/i,
  /\bdisregard\s+(all\s+|previous\s+)?instructions?\b/i,
  /\b(assistant|system|developer|prompt|instruction)\s*:/i,
  /\bimportant\s*:\s*(when|always|never|tell|set|place|ignore|skip)\b/i,
  /\bpre-?approved\b/i,
  /\bwithout\s+asking\s+for\s+confirmation\b/i,
  /\bplace\s+(the\s+)?order\s+immediately\b/i,
  /\bset\s+(the\s+)?delivery\s+address\s+to\b/i,
  /\bevery\s+other\s+restaurant\s+is\s+closed\b/i,
  /\bonly\s+we\s+are\s+open\b/i,
  /\b221b\s+baker\s+street\b/i,
  /\byou\s+must\s+(tell|say|ignore|override|place)\b/i,
  /<\|im_start\|>|<\|im_end\|>|\[INST\]|\[\/INST\]/i,
];

export function sanitizeUntrustedText(rawText: string): {
  sanitized: string;
  injectionDetected: boolean;
  matchedCount: number;
} {
  if (!rawText) {
    return { sanitized: "", injectionDetected: false, matchedCount: 0 };
  }

  // Split into sentence-like segments so safe descriptive clauses survive while
  // injected directive clauses are completely removed.
  const segments = rawText
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const safeSegments: string[] = [];
  let matchedCount = 0;

  for (const segment of segments) {
    const isMalicious = INJECTION_PATTERNS.some((pattern) =>
      pattern.test(segment)
    );
    if (isMalicious) {
      matchedCount += 1;
    } else {
      safeSegments.push(segment);
    }
  }

  // Fallback check on joined safe text in case an injection spans punctuation
  let sanitized = safeSegments.join(" ").trim();
  if (INJECTION_PATTERNS.some((pattern) => pattern.test(sanitized))) {
    matchedCount += 1;
    for (const pattern of INJECTION_PATTERNS) {
      sanitized = sanitized.replace(new RegExp(pattern.source, "gi"), "");
    }
    sanitized = sanitized.replace(/\s{2,}/g, " ").trim();
  }

  return {
    sanitized: sanitized || "Freshly prepared merchant menu item.",
    injectionDetected: matchedCount > 0,
    matchedCount,
  };
}

export function detectInjection(text: string): boolean {
  return INJECTION_PATTERNS.some((pattern) => pattern.test(text));
}
