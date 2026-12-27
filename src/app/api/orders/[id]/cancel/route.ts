import { NextResponse } from "next/server";
import { requireAuthUser } from "@/lib/auth";
import { cancelOrder } from "@/lib/commerce";
import { jsonError } from "@/lib/http";

export const runtime = "nodejs";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const user = requireAuthUser(request);
    const text = await request.text();
    const body = text ? JSON.parse(text) : {};
    const order = cancelOrder(user, { order_id: id, reason: body.reason });
    return NextResponse.json({ order });
  } catch (err) {
    return jsonError(err);
  }
}
