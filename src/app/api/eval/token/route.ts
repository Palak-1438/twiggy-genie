import { NextResponse } from "next/server";
import { issueEvalToken, type EvalTokenInput } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const text = await request.text();
    const body = (text ? JSON.parse(text) : {}) as EvalTokenInput;
    const evalSecretHeader = request.headers.get("x-eval-secret");
    const result = issueEvalToken(body, evalSecretHeader);
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    return jsonError(err);
  }
}
