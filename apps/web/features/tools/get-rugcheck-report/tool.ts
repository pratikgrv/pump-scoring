import { tool } from 'ai';
import { z } from 'zod';

export const getRugCheckReport = tool({
  description: 'Get a RugCheck risk report summary for a Solana token. Use this to analyze a token for potential rug pulls, risks, and insider networks.',
  inputSchema: z.object({
    tokenAddress: z.string().describe('The contract address (mint) of the Solana token'),
  }),
  execute: async ({ tokenAddress }) => {
    const url = `https://api.rugcheck.xyz/v1/tokens/${tokenAddress}/report/summary`;
    try {
      const res = await fetch(url);
      if (!res.ok) {
         throw new Error(`Failed to fetch RugCheck report: ${res.status}`);
      }
      const data = await res.json();
      
      // Return minimal metadata for LLM reasoning.
      // The UI component will fetch the full report.
      return {
        tokenAddress,
        score: data.score,
        score_normalised: data.score_normalised,
        // We still provide a few risks so the LLM can summarize them in text
        risks: data.risks?.slice(0, 3) || [], 
      };
    } catch (error: any) {
      return { error: error.message };
    }
  }
});
