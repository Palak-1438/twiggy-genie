import { NextResponse } from "next/server";
import { requireAuthUser, updateUserProfile } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const user = requireAuthUser(request);
    return NextResponse.json({ user });
  } catch (err) {
    return jsonError(err);
  }
}

export async function PATCH(request: Request) {
  try {
    const user = requireAuthUser(request);
    const body = await request.json();
    const updated = updateUserProfile(user.id, body);
    return NextResponse.json({ user: updated });
  } catch (err) {
    return jsonError(err);
  }
}
