import { NextResponse } from "next/server";
import { getOptionalAuthUser } from "@/lib/auth";
import { searchRestaurants } from "@/lib/commerce";
import { jsonError } from "@/lib/http";

export const runtime = "nodejs";

function parseNum(v: string | null): number | undefined {
  if (!v) return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

export async function GET(request: Request) {
  try {
    const user = getOptionalAuthUser(request);
    const { searchParams } = new URL(request.url);
    const openOnlyParam = searchParams.get("open_only");
    const result = searchRestaurants(
      {
        city: searchParams.get("city") ?? undefined,
        query: searchParams.get("query") ?? undefined,
        cuisine: searchParams.get("cuisine") ?? undefined,
        open_only: openOnlyParam === null ? true : openOnlyParam !== "false",
        dish_query: searchParams.get("dish_query") ?? undefined,
        max_price: parseNum(searchParams.get("max_price")),
        max_eta_minutes: parseNum(searchParams.get("max_eta_minutes")),
        min_spice: parseNum(searchParams.get("min_spice")),
        max_spice: parseNum(searchParams.get("max_spice")),
        limit: parseNum(searchParams.get("limit")),
        lat: parseNum(searchParams.get("lat")),
        lng: parseNum(searchParams.get("lng")),
      },
      user
    );
    return NextResponse.json(result);
  } catch (err) {
    return jsonError(err);
  }
}
