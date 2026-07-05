import { getTokenPriceChart } from './get-token-price-chart';
import { getPumfunCandles } from './get-pumpfun-candles';
import { getRugCheckReport } from './get-rugcheck-report';

export const chatTools = {
  getTokenPriceChart,
  getPumfunCandles,
  getRugCheckReport,
};

export type ChatTools = typeof chatTools;
