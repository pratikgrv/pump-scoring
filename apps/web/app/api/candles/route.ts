import { NextResponse } from 'next/server';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const tokenAddress = searchParams.get('tokenAddress');
  const interval = searchParams.get('interval') || '15m';
  const limit = searchParams.get('limit') || '100';
  const createdTs = searchParams.get('createdTs') || (Date.now() - 7 * 24 * 60 * 60 * 1000).toString();

  if (!tokenAddress) {
    return NextResponse.json({ error: 'tokenAddress is required' }, { status: 400 });
  }

  const url = `https://swap-api.pump.fun/v2/coins/${tokenAddress}/candles?interval=${interval}&limit=${limit}&currency=USD&createdTs=${createdTs}&program=pump`;

  try {
    const res = await fetch(url);
    if (!res.ok) {
      return NextResponse.json({ error: `Failed to fetch candles: ${res.status}` }, { status: res.status });
    }
    const data = await res.json();
    return NextResponse.json(data);
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
