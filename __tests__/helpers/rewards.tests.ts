import { FACTOR_PRECISION, PRICE_PRECISION } from '@helpers/numbers';
import { getMarketRewardsAPRs } from '@helpers/rewards';
import { RewardsState, StateType } from '@types';

import { MOCK_MARKETS } from '../mocks/mockMarkets';

const LOADING_REWARDS_STATE: RewardsState = [StateType.Loading];

const institutionalMarket = MOCK_MARKETS.find((market) => market.institutional);

if (institutionalMarket === undefined) {
  throw new Error('Expected an institutional market to be configured');
}

describe('getMarketRewardsAPRs', () => {
  it('institutional market: uses institutionalSupplyRewardRate, borrowRewardsAPR is 0', () => {
    const market = { institutional: true, chainInformation: { chainId: 1 } } as any;
    // Supply and borrow totals are in dollars at PRICE_PRECISION: $1M supplied, $500k borrowed
    const result = getMarketRewardsAPRs(
      market,
      LOADING_REWARDS_STATE,
      1_000_000n * 10n ** BigInt(PRICE_PRECISION),
      500_000n * 10n ** BigInt(PRICE_PRECISION)
    );

    expect(result.isInstitutional).toBe(true);
    expect(result.borrowRewardsAPR).toBe(0n);
    // 2,000 a day over $1M is 73%
    expect(result.supplyRewardsAPR).toBe(73n * 10n ** BigInt(FACTOR_PRECISION - 2));
  });

  it('institutional market: the rate comes from whitelisted supply, not total supply', () => {
    const totalSupply = 10_000_000n * 10n ** 8n;
    const whitelistedSupply = 4_000_000n * 10n ** 8n;
    const result = getMarketRewardsAPRs(institutionalMarket, LOADING_REWARDS_STATE, totalSupply, 0n, whitelistedSupply);

    // 2,000 a day over $4M is 18.25%; over the $10M total it would be 7.3%
    expect(result.supplyRewardsAPR).toBe(1825n * 10n ** 14n);
  });

  it('institutional market: no rate while whitelisted supply is under the minimum, whatever the total', () => {
    const result = getMarketRewardsAPRs(
      institutionalMarket,
      LOADING_REWARDS_STATE,
      10_000_000n * 10n ** 8n,
      0n,
      499_999n * 10n ** 8n
    );

    expect(result.supplyRewardsAPR).toBe(0n);
  });

  it('institutional market: falls back to total supply when whitelisted supply could not be read', () => {
    const result = getMarketRewardsAPRs(institutionalMarket, LOADING_REWARDS_STATE, 10_000_000n * 10n ** 8n, 0n, undefined);

    expect(result.supplyRewardsAPR).toBe(73n * 10n ** 15n);
  });

  it('market without rewards data available yet: returns 0n APRs, no throw', () => {
    const market = {
      rewardsOverwrite: {
        borrowCompPerDay: 10n * 10n ** 18n,
        supplyCompPerDay: 20n * 10n ** 18n,
        rewardsAssetSymbol: 'COMP',
      },
      marketAddress: '0xAbC0000000000000000000000000000000AbC0',
      chainInformation: { chainId: 1 },
    } as any;

    const result = getMarketRewardsAPRs(market, LOADING_REWARDS_STATE, 1_000_000n, 500_000n);

    expect(result.borrowRewardsAPR).toBe(0n);
    expect(result.supplyRewardsAPR).toBe(0n);
  });

  it('rewardsOverwrite market with explicit APR override: uses the override directly, ignores compPerDay math', () => {
    const market = {
      rewardsOverwrite: {
        borrowRewardsAPR: 123n,
        supplyRewardsAPR: 456n,
        rewardsAssetSymbol: 'COMP',
      },
      chainInformation: { chainId: 1 },
    } as any;

    const result = getMarketRewardsAPRs(market, LOADING_REWARDS_STATE, 1_000_000n, 500_000n);

    expect(result.borrowRewardsAPR).toBe(123n);
    expect(result.supplyRewardsAPR).toBe(456n);
  });

  it('rewardsOverwrite market without explicit APR: computes via getRewardsAPR using rewardsState lookup', () => {
    const market = {
      rewardsOverwrite: {
        borrowCompPerDay: 10n * 10n ** 18n,
        supplyCompPerDay: 20n * 10n ** 18n,
        rewardsAssetSymbol: 'COMP',
      },
      marketAddress: '0xAbC0000000000000000000000000000000AbC0',
      chainInformation: { chainId: 1 },
    } as any;

    const rewardsState: RewardsState = [
      StateType.Hydrated,
      [[1, { rewardsStates: [{ comet: '0xabc0000000000000000000000000000000abc0', rewardAsset: { price: 60n * 10n ** 8n } }] }]],
    ] as any;

    const result = getMarketRewardsAPRs(market, rewardsState, 1_000_000n * 10n ** 8n, 500_000n * 10n ** 8n);

    expect(result.borrowRewardsAPR).toBeGreaterThan(0n);
    expect(result.supplyRewardsAPR).toBeGreaterThan(0n);
  });

  it('plain market (no rewardsOverwrite, not institutional): both APRs are 0', () => {
    const market = { chainInformation: { chainId: 1 } } as any;
    const result = getMarketRewardsAPRs(market, LOADING_REWARDS_STATE, 1_000_000n, 500_000n);

    expect(result.borrowRewardsAPR).toBe(0n);
    expect(result.supplyRewardsAPR).toBe(0n);
  });
});