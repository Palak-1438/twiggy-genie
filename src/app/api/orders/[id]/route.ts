import { NextResponse } from "next/server";
import { requireAuthUser } from "@/lib/auth";
import { trackOrder } from "@/lib/commerce";
import { jsonError } from "@/lib/http";

export const runtime = "nodejs";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const user = requireAuthUser(request);
    const order = trackOrder(user, { order_id: id });
    return NextResponse.json({ order });
  } catch (err) {
    return jsonError(err);
  }
}
