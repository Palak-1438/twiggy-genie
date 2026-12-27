import { NextResponse } from "next/server";
import { requireAuthUser } from "@/lib/auth";
import { clearCart, viewCart } from "@/lib/commerce";
import { jsonError } from "@/lib/http";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const user = requireAuthUser(request);
    return NextResponse.json(viewCart(user));
  } catch (err) {
    return jsonError(err);
  }
}

export async function DELETE(request: Request) {
  try {
    const user = requireAuthUser(request);
    return NextResponse.json(clearCart(user));
  } catch (err) {
    return jsonError(err);
  }
}
