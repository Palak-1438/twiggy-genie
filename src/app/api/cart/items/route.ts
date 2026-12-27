import { NextResponse } from "next/server";
import { requireAuthUser } from "@/lib/auth";
import { addToCart } from "@/lib/commerce";
import { jsonError } from "@/lib/http";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const user = requireAuthUser(request);
    const body = await request.json();
    const cart = addToCart(user, body);
    return NextResponse.json(cart);
  } catch (err) {
    return jsonError(err);
  }
}

export async function PATCH(request: Request) {
  try {
    const user = requireAuthUser(request);
    const body = await request.json();
    const cart = addToCart(user, { action: "set", ...body });
    return NextResponse.json(cart);
  } catch (err) {
    return jsonError(err);
  }
}
