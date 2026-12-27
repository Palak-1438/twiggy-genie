import { NextResponse } from "next/server";
import { loginUser } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const result = loginUser(body);
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    return jsonError(err);
  }
}
