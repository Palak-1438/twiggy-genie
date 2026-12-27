import { NextResponse } from "next/server";
import { requireAuthUser } from "@/lib/auth";
import { advanceOrderLifecycle } from "@/lib/commerce";
import { jsonError } from "@/lib/http";

export const runtime = "nodejs";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const user = requireAuthUser(request);
    const order = advanceOrderLifecycle(user, id);
    return NextResponse.json({ order });
  } catch (err) {
    return jsonError(err);
  }
}
