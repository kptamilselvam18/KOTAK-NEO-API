import assert from 'node:assert/strict';
import test from 'node:test';
import { generateSignals } from '../src/signalLogic.ts';

const quote = (ltp, atp, oiChange) => ({ ltp, atp, oi: 1000, oiChange, v: 1 });
const chain = [
  { pSymbol: 'ATM_CE', pTrdSymbol: 'NIFTY', lExpiryDate: '1', dStrikePrice: '100', pOptionType: 'CE', pInstType: 'OPTIDX' },
  { pSymbol: 'ITM_CE', pTrdSymbol: 'NIFTY', lExpiryDate: '1', dStrikePrice: '50', pOptionType: 'CE', pInstType: 'OPTIDX' },
];

test('generates a call signal only when all conditions pass', () => {
  const signals = generateSignals(
    100,
    chain.map(item => item.pSymbol === 'ATM_CE' ? { ...item, dStrikePrice: '100' } : { ...item, dStrikePrice: '50' }),
    { ATM_CE: quote(10, 20, 0), ITM_CE: quote(100, 105, -1) },
    [90, 91, 92, 93, 94, 95, 96, 97],
    [],
    new Date('2026-01-01T10:20:30Z'),
  );
  assert.equal(signals.length, 1);
  assert.equal(signals[0].type, 'CALL');
  assert.equal(signals[0].strike, 50);
});

test('does not duplicate an existing signal', () => {
  const existing = [{
    id: 'ITM_CE-50-CE-old',
    strike: 50,
    type: 'CALL',
    timestamp: '10:20:30',
    conditions: { spotAtp: true, relativeStrength: true, momentum: true, shortCovering: true },
    details: { itmDiff: 3, atmDiff: 5, sma5: 94, sma8: 92 },
  }];
  const signals = generateSignals(
    100,
    chain.map(item => item.pSymbol === 'ATM_CE' ? { ...item, dStrikePrice: '100' } : { ...item, dStrikePrice: '50' }),
    { ATM_CE: quote(10, 20, 0), ITM_CE: quote(100, 105, -1) },
    [90, 91, 92, 93, 94, 95, 96, 97],
    existing,
  );
  assert.equal(signals.length, 0);
});
