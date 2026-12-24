import { NextResponse } from "next/server";
import { REQUIRED_KEYS, missingKeys } from "@/lib/env";

export const runtime = "nodejs";

export async function GET() {
  const missing = missingKeys();
  return NextResponse.json({
    ok: true,
    ready: missing.length === 0,
    requiredKeys: REQUIRED_KEYS,
    missingKeys: missing.map((key) => key.name),
  });
}
