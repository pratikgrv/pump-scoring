import { tool } from 'ai';
import { z } from 'zod';

export const getTokenPriceChart = tool({
  description: 'Get a price chart for a specific token (e.g., Solana, Bitcoin, Ethereum, etc.)',
  inputSchema: z.object({
    token: z.string().describe('The name or symbol of the token'),
    days: z.number().optional().default(7).describe('Number of days of history'),
  }),
  execute: async ({ token, days }) => {
    // We only return metadata. The UI component will fetch/generate the heavy data.
    // For this mock implementation, we'll calculate the current price here to give the LLM context.
    let basePrice = 150;
    const t = token.toLowerCase();
    if (t.includes('sol')) basePrice = 145;
    else if (t.includes('btc') || t.includes('bitcoin')) basePrice = 64000;
    else if (t.includes('eth') || t.includes('ethereum')) basePrice = 3200;
    else basePrice = 1 + Math.random() * 10;

    // Simulate the price change to give the LLM something to talk about
    const changePercent = (Math.random() - 0.45) * 15; // Random -5% to +10%

    return {
      symbol: token.toUpperCase(),
      currentPrice: parseFloat(basePrice.toFixed(2)),
      changePercent: parseFloat(changePercent.toFixed(2)),
      period: `${days}d`,
      days
    };
  },
});
