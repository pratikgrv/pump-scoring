import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { prediction } from "@/db/schema";
import { asc, eq } from "drizzle-orm";

export const revalidate = 0; // always fresh — used for detail page

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ mint: string }> },
) {
  try {
    const { mint } = await params;

    if (!mint) {
      return NextResponse.json({ error: "mint is required" }, { status: 400 });
    }

    const rows = await db
      .select()
      .from(prediction)
      .where(eq(prediction.mint, mint))
      .orderBy(asc(prediction.updatedAt));

    return NextResponse.json(rows);
  } catch (err) {
    console.error("[/api/predictions/[mint]] error:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}
