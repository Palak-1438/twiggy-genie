import { NextResponse } from "next/server";
import { getOptionalAuthUser } from "@/lib/auth";
import { getMenu } from "@/lib/commerce";
import { jsonError } from "@/lib/http";

export const runtime = "nodejs";

function parseNum(v: string | null): number | undefined {
  if (!v) return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const user = getOptionalAuthUser(request);
    const { searchParams } = new URL(request.url);
    const result = getMenu(
      {
        restaurant_id: id,
        query: searchParams.get("query") ?? undefined,
        max_price: parseNum(searchParams.get("max_price")),
        min_spice: parseNum(searchParams.get("min_spice")),
        max_spice: parseNum(searchParams.get("max_spice")),
        include_unsafe: searchParams.get("include_unsafe") === "true",
      },
      user
    );
    return NextResponse.json(result);
  } catch (err) {
    return jsonError(err);
  }
}
