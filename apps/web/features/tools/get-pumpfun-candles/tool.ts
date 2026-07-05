import { tool } from 'ai';
import { z } from 'zod';

export const getPumfunCandles = tool({
  description: 'Get candlestick chart data for a pump.fun token (ends with pump). Use this specifically when users ask for candlestick data for a pump token.',
  inputSchema: z.object({
    tokenAddress: z.string().describe('The contract address of the pump.fun token'),
    interval: z.string().optional().default('15m').describe('Candle interval, e.g., 1m, 5m, 15m, 1h, 4h, 1d'),
    limit: z.number().optional().default(100).describe('Number of candles to fetch (max 1000)'),
    createdTs: z.number().optional().describe('Optional pool creation timestamp in milliseconds. Defaults to 7 days ago if not specified.'),
  }),
  execute: async ({ tokenAddress, interval, limit, createdTs }) => {
    // Default to 7 days ago if not provided to ensure we get data
    const ts = createdTs || (Date.now() - 7 * 24 * 60 * 60 * 1000);
    const url = `https://swap-api.pump.fun/v2/coins/${tokenAddress}/candles?interval=${interval}&limit=${limit}&currency=USD&createdTs=${ts}&program=pump`;
    
    try {
      const res = await fetch(url);
      if (!res.ok) {
         throw new Error(`Failed to fetch candles: ${res.status}`);
      }
      const data = await res.json();
      
      // Data is an array of { timestamp, open, high, low, close, volume }
      const formattedData = data.map((d: any) => ({
        timestamp: d.timestamp,
        open: parseFloat(d.open),
        high: parseFloat(d.high),
        low: parseFloat(d.low),
        close: parseFloat(d.close),
      }));

      if (formattedData.length === 0) {
        throw new Error('No candle data returned');
      }

      const lastCandle = formattedData[formattedData.length - 1];
      const firstCandle = formattedData[0];
      const currentPrice = lastCandle.close;
      const changePercent = ((currentPrice - firstCandle.open) / firstCandle.open) * 100;
      
      const highestHigh = Math.max(...formattedData.map((d: any) => d.high));
      const lowestLow = Math.min(...formattedData.map((d: any) => d.low));

      // ONLY RETURN METADATA/SUMMARIES! The component fetches the heavy array.
      return {
        tokenAddress,
        symbol: tokenAddress.slice(0, 4) + '...' + tokenAddress.slice(-4),
        currentPrice,
        changePercent: parseFloat(changePercent.toFixed(2)),
        highestHigh,
        lowestLow,
        period: interval,
        interval,
        limit,
        createdTs: ts
      };
    } catch (error: any) {
      return { error: error.message };
    }
  }
});
