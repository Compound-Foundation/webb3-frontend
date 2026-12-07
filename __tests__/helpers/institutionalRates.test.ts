import { INSTITUTIONAL_BOOST_END_DATE_LABEL, institutionalSupplyRewardRate } from '@helpers/institutionalRates';
import { getMarkets } from '@helpers/markets';
import { FACTOR_PRECISION, PRICE_PRECISION } from '@helpers/numbers';

const dollars = (amount: number) => BigInt(amount) * 10n ** BigInt(PRICE_PRECISION);
const rate = (fraction: number) => BigInt(Math.round(fraction * 10 ** 6)) * 10n ** BigInt(FACTOR_PRECISION - 6);

const institutionalMarket = getMarkets(true).find((market) => market.institutional);
const standardMarket = getMarkets(true).find((market) => !market.institutional);

if (institutionalMarket === undefined || standardMarket === undefined) {
  throw new Error('Expected both an institutional and a standard market to be configured');
}

describe('institutionalSupplyRewardRate', () => {
  test('shows no rate below the minimum whitelisted supply', () => {
    expect(institutionalSupplyRewardRate(dollars(0))).toEqual(0n);
    expect(institutionalSupplyRewardRate(dollars(499_999))).toEqual(0n);
  });

  test('spreads 2,000 USDC a day over the whitelisted supply', () => {
    expect(institutionalSupplyRewardRate(dollars(500_000))).toEqual(rate(1.46));
    expect(institutionalSupplyRewardRate(dollars(1_000_000))).toEqual(rate(0.73));
    expect(institutionalSupplyRewardRate(dollars(5_000_000))).toEqual(rate(0.146));
    expect(institutionalSupplyRewardRate(dollars(10_000_000))).toEqual(rate(0.073));
    expect(institutionalSupplyRewardRate(dollars(20_000_000))).toEqual(rate(0.0365));
  });

  test('falls continuously, without levels', () => {
    expect(institutionalSupplyRewardRate(dollars(1_200_000))).toEqual(
      (730_000n * 10n ** BigInt(FACTOR_PRECISION)) / 1_200_000n,
    );
    expect(institutionalSupplyRewardRate(dollars(999_999))).toBeGreaterThan(
      institutionalSupplyRewardRate(dollars(1_000_000)),
    );
  });

  test('has no lower bound as whitelisted supply grows', () => {
    expect(institutionalSupplyRewardRate(dollars(40_000_000))).toEqual(rate(0.01825));
    expect(institutionalSupplyRewardRate(dollars(100_000_000))).toEqual(rate(0.0073));
  });
});

describe('INSTITUTIONAL_BOOST_END_DATE_LABEL', () => {
  test('shows the end of the second season of USDC rewards', () => {
    expect(INSTITUTIONAL_BOOST_END_DATE_LABEL).toBe('March 9, 2027');
  });
});
