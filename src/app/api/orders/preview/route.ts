import { NextResponse } from "next/server";
import { requireAuthUser } from "@/lib/auth";
import { previewOrder } from "@/lib/commerce";
import { jsonError } from "@/lib/http";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const user = requireAuthUser(request);
    const text = await request.text();
    const body = text ? JSON.parse(text) : {};
    const preview = previewOrder(user, body);
    return NextResponse.json(preview);
  } catch (err) {
    return jsonError(err);
  }
}
