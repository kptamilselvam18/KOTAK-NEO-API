import { Quote, Scrip, Signal } from './types';

export function generateSignals(
  spot: number,
  chain: Scrip[],
  currentQuotes: Record<string, Quote>,
  history: number[],
  existingSignals: Signal[],
  now = new Date(),
): Signal[] {
  const newSignals: Signal[] = [];
  const atm = Math.round(spot / 50) * 50;
  const sma5 = history.length >= 5 ? history.slice(-5).reduce((a, b) => a + b, 0) / 5 : 0;
  const sma8 = history.length >= 8 ? history.slice(-8).reduce((a, b) => a + b, 0) / 8 : 0;

  for (const scrip of chain) {
    const quote = currentQuotes[scrip.pSymbol];
    if (!quote || quote.ltp === 0) continue;

    const strike = parseFloat(scrip.dStrikePrice);
    const isCall = scrip.pOptionType === 'CE';
    const isItm = isCall ? strike < atm : strike > atm;
    if (!isItm) continue;

    const atmScrip = chain.find(
      item => parseFloat(item.dStrikePrice) === atm && item.pOptionType === scrip.pOptionType,
    );
    const atmQuote = atmScrip ? currentQuotes[atmScrip.pSymbol] : null;
    if (!atmQuote || atmQuote.ltp === 0) continue;

    const itmDiff = quote.atp - quote.ltp;
    const atmDiff = atmQuote.atp - atmQuote.ltp;
    const conditions = {
      spotAtp: isCall ? spot < quote.atp : spot > quote.atp,
      relativeStrength: itmDiff < atmDiff,
      momentum: isCall ? sma5 > sma8 : sma5 < sma8,
      shortCovering: quote.oiChange < 0,
    };

    if (!Object.values(conditions).every(Boolean)) continue;

    const signalId = `${scrip.pSymbol}-${strike}-${scrip.pOptionType}`;
    if (existingSignals.some(signal => signal.id.startsWith(signalId))) continue;

    newSignals.push({
      id: `${signalId}-${now.getTime()}`,
      strike,
      type: isCall ? 'CALL' : 'PUT',
      timestamp: now.toTimeString().slice(0, 8),
      conditions,
      details: { itmDiff, atmDiff, sma5, sma8 },
    });
  }

  return newSignals;
}
