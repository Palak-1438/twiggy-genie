import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { ensureSeeded } from "@/lib/seed";
import { jsonError } from "@/lib/http";
import { getGeminiModel, isGeminiConfigured } from "../../../../server/gemini";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const db = getDb();
    ensureSeeded(db);
    const restCount = (
      db.prepare("SELECT COUNT(*) as cnt FROM restaurants").get() as {
        cnt: number;
      }
    ).cnt;
    const dishCount = (
      db.prepare("SELECT COUNT(*) as cnt FROM dishes").get() as { cnt: number }
    ).cnt;
    return NextResponse.json({
      status: "ok",
      service: "twiggy-genie",
      sqlite: "connected",
      restaurants: restCount,
      dishes: dishCount,
      gemini_configured: isGeminiConfigured(),
      gemini_model: getGeminiModel(),
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return jsonError(err);
  }
}
