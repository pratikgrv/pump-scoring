import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { prediction } from "@/db/schema";
import { eq, and } from "drizzle-orm";

// Secret check — prevents random internet traffic from writing predictions.
// Python state_manager sends this in the x-ingest-secret header.
const INGEST_SECRET = process.env.INGEST_SECRET ?? "";

export async function POST(req: NextRequest) {
  // Auth guard
  if (INGEST_SECRET) {
    const provided = req.headers.get("x-ingest-secret") ?? "";
    if (provided !== INGEST_SECRET) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const { mint, name, symbol, trigger, score, label, mcap_sol, mcap_usd,
          sol_price_usd, elapsed_seconds, graduated, features,
          sentiment_score, social_mentions } = body as Record<string, unknown>;

  if (!mint || !trigger || score === undefined) {
    return NextResponse.json(
      { error: "Missing required fields: mint, trigger, score" },
      { status: 422 },
    );
  }

  // Derive label if inference service didn't send it
  const resolvedLabel =
    (label as string) ??
    ((score as number) >= 0.9 ? "strong_buy" : (score as number) >= 0.7 ? "watch" : "avoid");

  try {
    await db
      .insert(prediction)
      .values({
        mint:           String(mint),
        name:           String(name ?? ""),
        symbol:         String(symbol ?? ""),
        trigger:        String(trigger),
        score:          Number(score),
        label:          resolvedLabel,
        mcapSol:        mcap_sol != null ? Number(mcap_sol) : null,
        mcapUsd:        mcap_usd != null ? Number(mcap_usd) : null,
        solPriceUsd:    sol_price_usd != null ? Number(sol_price_usd) : null,
        elapsedSeconds: elapsed_seconds != null ? Number(elapsed_seconds) : null,
        graduated:      Boolean(graduated ?? false),
        features:       (features as Record<string, number>) ?? null,
        sentimentScore: sentiment_score != null ? Number(sentiment_score) : null,
        socialMentions: social_mentions != null ? Number(social_mentions) : null,
      })
      .onConflictDoUpdate({
        target: [prediction.mint, prediction.trigger],
        set: {
          score:          Number(score),
          label:          resolvedLabel,
          mcapSol:        mcap_sol != null ? Number(mcap_sol) : undefined,
          mcapUsd:        mcap_usd != null ? Number(mcap_usd) : undefined,
          solPriceUsd:    sol_price_usd != null ? Number(sol_price_usd) : undefined,
          elapsedSeconds: elapsed_seconds != null ? Number(elapsed_seconds) : undefined,
          graduated:      Boolean(graduated ?? false),
          features:       (features as Record<string, number>) ?? undefined,
          sentimentScore: sentiment_score != null ? Number(sentiment_score) : undefined,
          socialMentions: social_mentions != null ? Number(social_mentions) : undefined,
          updatedAt:      new Date(),
        },
      });

    return NextResponse.json({ ok: true }, { status: 200 });
  } catch (err) {
    console.error("[predictions/ingest] DB error:", err);
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }
}
