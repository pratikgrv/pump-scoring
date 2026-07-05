import { convertToModelMessages, streamText, UIMessage } from 'ai';
import { google } from "@ai-sdk/google"
import { auth } from "@/lib/auth"
import { headers } from "next/headers"
import { db } from "@/db"
import { user } from "@/db/schema"
import { eq } from "drizzle-orm"
import { chatTools } from "@/features/tools"
import { createOpenRouter } from '@openrouter/ai-sdk-provider';
// Allow streaming responses up to 30 seconds
export const maxDuration = 30;

 const openrouter = createOpenRouter({
    apiKey: process.env.OPENROUTER_API_KEY,
  });
export async function POST(req: Request) {
  try {
    const session = await auth.api.getSession({
      headers: await headers()
    })

    if (!session) {
      return new Response("Unauthorized", { status: 401 })
    }

    const [dbUser] = await db.select().from(user).where(eq(user.id, session.user.id))

    if (!dbUser) {
      return new Response("User not found", { status: 401 })
    }

    const now = new Date()
    const isNewDay = dbUser.lastMessageAt.toDateString() !== now.toDateString()
    const currentCount = isNewDay ? 0 : dbUser.messageCount

    if (dbUser.isAnonymous && currentCount >= 10) {
      return new Response("Guest message limit reached. Please connect your wallet to continue.", {
        status: 403
      })
    }

    // Increment message count and update timestamp
    await db.update(user)
      .set({ 
        messageCount: currentCount + 1,
        lastMessageAt: now
      })
      .where(eq(user.id, dbUser.id))

    const { messages }: { messages: UIMessage[] } = await req.json();

    const result = streamText({
      model:openrouter("openrouter/free"),
      system: "You are a helpful assistant. If a user asks about general token prices or analysis, use the getTokenPriceChart tool to show them a chart. If they specifically ask for candlestick data for a pump.fun token (e.g. token ending in 'pump'), use the getPumfunCandles tool. If they ask to check a token for safety, rug pulls, risk, or insider analysis, use the getRugCheckReport tool. Always provide a brief summary of the results after calling a tool.",
      messages: await convertToModelMessages(messages),
      tools: chatTools,
     
    })

    return result.toUIMessageStreamResponse();
  } catch (err) {
    console.error('Error in chat API route:', err);
    return new Response(JSON.stringify({ error: (err as Error).message || 'Error' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
}
