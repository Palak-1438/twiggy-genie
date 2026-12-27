import { NextResponse } from "next/server";
import { requireAuthUser } from "@/lib/auth";
import { listOrders, placeOrder } from "@/lib/commerce";
import { jsonError } from "@/lib/http";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const user = requireAuthUser(request);
    const orders = listOrders(user);
    return NextResponse.json({ orders });
  } catch (err) {
    return jsonError(err);
  }
}

export async function POST(request: Request) {
  try {
    const user = requireAuthUser(request);
    const body = await request.json();
    const order = placeOrder(user, body);
    return NextResponse.json({ order }, { status: 201 });
  } catch (err) {
    return jsonError(err);
  }
}
