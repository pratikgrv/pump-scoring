export async function fetchMockPriceChartData(token: string, days: number = 7) {
  // Simulate a network delay
  await new Promise(resolve => setTimeout(resolve, 800));

  const data = [];
  let basePrice = 150;
  
  const t = token.toLowerCase();
  if (t.includes('sol')) basePrice = 145;
  else if (t.includes('btc') || t.includes('bitcoin')) basePrice = 64000;
  else if (t.includes('eth') || t.includes('ethereum')) basePrice = 3200;
  else basePrice = 1 + Math.random() * 10;

  const now = Date.now();
  const points = days * 24; // Hourly points
  let currentPrice = basePrice;

  for (let i = points; i >= 0; i--) {
    const time = now - i * 60 * 60 * 1000;
    // Add some volatility
    const volatility = currentPrice * 0.015;
    const change = (Math.random() - 0.48) * volatility; // Slight upward bias
    currentPrice += change;
    data.push({
      date: new Date(time).toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: '2-digit' }),
      timestamp: time,
      price: parseFloat(currentPrice.toFixed(2)),
    });
  }

  return data;
}
