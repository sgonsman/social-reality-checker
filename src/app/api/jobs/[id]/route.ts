import { NextResponse } from "next/server";
import { getJob } from "@/lib/jobs";

export const runtime = "nodejs";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const job = getJob(id);
  if (!job) {
    return NextResponse.json({ error: "That job was not found. Local jobs last only while the app is running." }, { status: 404 });
  }
  return NextResponse.json(job, {
    headers: { "Cache-Control": "no-store" },
  });
}
