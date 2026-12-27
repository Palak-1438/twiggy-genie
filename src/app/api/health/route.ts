import path from "node:path";
import { NextResponse } from "next/server";
import { getDb, resolveDbPath } from "@/lib/db";
import { ensureSeeded } from "@/lib/seed";
import { getGeminiModel, isGeminiConfigured } from "../../../../server/gemini";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const db = getDb();
    db.prepare("SELECT 1").get();
    ensureSeeded(db);

    const restCount = (
      db.prepare("SELECT COUNT(*) as cnt FROM restaurants").get() as {
        cnt: number;
      }
    ).cnt;
    const dishCount = (
      db.prepare("SELECT COUNT(*) as cnt FROM dishes").get() as { cnt: number }
    ).cnt;

    const dbPath = resolveDbPath();
    const defaultLocal = path.resolve(process.cwd(), "data/twiggy.db");
    const isCustomPersistent =
      Boolean(process.env.DATABASE_PATH?.trim()) && dbPath !== defaultLocal;

    if (restCount < 120 || dishCount < 3000) {
      return NextResponse.json(
        {
          status: "degraded",
          service: "twiggy-genie",
          sqlite: "connected",
          error: "Dataset incomplete",
          restaurants: restCount,
          dishes: dishCount,
        },
        { status: 503 }
      );
    }

    return NextResponse.json({
      status: "ok",
      service: "twiggy-genie",
      sqlite: "connected",
      storage: isCustomPersistent ? "persistent-configured" : "local-sqlite",
      restaurants: restCount,
      dishes: dishCount,
      gemini_configured: isGeminiConfigured(),
      gemini_model: getGeminiModel(),
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Health check failed";
    return NextResponse.json(
      {
        status: "error",
        service: "twiggy-genie",
        sqlite: "error",
        error: message,
      },
      { status: 503 }
    );
  }
}
