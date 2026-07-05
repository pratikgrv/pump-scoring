import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { prediction } from "@/db/schema";
import { desc, eq, gte, sql } from "drizzle-orm";

export const revalidate = 8; // ISR: revalidate every 8 seconds

const TABS = [
  "time_1m",
  "time_5m",
  "time_15m",
  "sol_50",
  "sol_100",
  "sol_250",
  "trending",
  "graduated",
] as const;
type Tab = (typeof TABS)[number];

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const tab    = (searchParams.get("tab") ?? "time_15m") as Tab;
  const limit  = Math.min(Number(searchParams.get("limit") ?? 50), 100);

  const thirtyMinAgo = new Date(Date.now() - 30 * 60 * 1000);

  let rows;

  if (tab === "trending") {
    // Highest scores across ALL triggers in the last 30 min
    rows = await db
      .select()
      .from(prediction)
      .where(gte(prediction.createdAt, thirtyMinAgo))
      .orderBy(desc(prediction.score))
      .limit(limit);
  } else if (tab === "graduated") {
    rows = await db
      .select()
      .from(prediction)
      .where(eq(prediction.graduated, true))
      .orderBy(desc(prediction.updatedAt))
      .limit(limit);
  } else {
    // Time-based or SOL-based trigger tab
    rows = await db
      .select()
      .from(prediction)
      .where(eq(prediction.trigger, tab))
      .orderBy(desc(prediction.updatedAt))
      .limit(limit);
  }

  return NextResponse.json(rows);
}
