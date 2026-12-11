import { sanitizeMarketSummary } from '@pages/markets/hooks/useMarketsOverviewState';
import { LatestMarketSummaryResponse, StateType } from '@types';

import { MOCK_MARKETS } from '../../../mocks/mockMarkets';

type MarketSummaryInput = Parameters<typeof sanitizeMarketSummary>[1];

// Ethereum Mainnet USDC comet
const MAINNET_USDC_COMET = '0xc3d688B66703497DAA19211EEdff47f25384cdc3';

const makeResponse = (
  chainId: number,
  cometAddress: string,
  collateralAssetSymbols: string[] | null,
  totalSupplyValue = '0',
  baseUsdPrice = '1'
) => ({
  chainId,
  comet: { address: cometAddress },
  borrowApr: '0',
  supplyApr: '0',
  totalBorrowValue: '0',
  totalSupplyValue,
  totalCollateralValue: '0',
  utilization: '0',
  timestamp: 0,
  date: '2026-06-22',
  baseUsdPrice,
  collateralAssetSymbols,
});

describe('sanitizeMarketSummary', () => {
  test('strips legacy collateral for mainnet USDC comet', () => {
    const result = sanitizeMarketSummary(
      MOCK_MARKETS,
      makeResponse(1, MAINNET_USDC_COMET, ['WBTC', 'USDe', 'COMP', 'deUSD', 'LINK']) as any,
    );
    expect(result.collateralAssetSymbols).toEqual(['WBTC', 'COMP', 'LINK']);
  });

  test('leaves collateral untouched for non-configured comet', () => {
    const result = sanitizeMarketSummary(
      MOCK_MARKETS,
      makeResponse(8453, '0x0000000000000000000000000000000000000001', ['WBTC', 'USDe', 'COMP']) as any,
    );
    expect(result.collateralAssetSymbols).toEqual(['WBTC', 'USDe', 'COMP']);
  });

  test('returns empty array when collateralAssetSymbols is null', () => {
    const result = sanitizeMarketSummary(MOCK_MARKETS, makeResponse(1, MAINNET_USDC_COMET, null) as any);
    expect(result.collateralAssetSymbols).toEqual([]);
  });

  test('collects the symbols of collaterals in the error status', () => {
    const result = sanitizeMarketSummary(MOCK_MARKETS, {
      ...makeResponse(1, MAINNET_USDC_COMET, ['WBTC', 'COMP']),
      collaterals: [
        { address: '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599', symbol: 'WBTC', status: 'error' },
        { address: '0xc00e94Cb662C3520282E6f5717214004A7f26888', symbol: 'COMP', status: 'success' },
      ],
    } as LatestMarketSummaryResponse);
    expect(result.errorCollateralSymbols).toEqual(['WBTC']);
  });

  test('has no error collaterals when the summary has no collaterals field', () => {
    const result = sanitizeMarketSummary(
      MOCK_MARKETS,
      makeResponse(1, MAINNET_USDC_COMET, ['WBTC']) as LatestMarketSummaryResponse
    );
    expect(result.errorCollateralSymbols).toEqual([]);
  });

  test('keeps a market in the error status, which comes without numbers', () => {
    const result = sanitizeMarketSummary(MOCK_MARKETS, {
      chainId: 1,
      comet: { address: MAINNET_USDC_COMET },
      status: 'error',
      timestamp: 0,
      date: '2026-06-22',
    } as LatestMarketSummaryResponse);
    expect(result.status).toBe('error');
    expect(result.utilization).toBe(0n);
    expect(result.totalSupplyValue).toBe(0n);
    expect(result.collateralAssetSymbols).toEqual([]);
  });

  describe('institutional market boosted rate', () => {
    const institutionalMarket = MOCK_MARKETS.find((market) => market.institutional);
    if (institutionalMarket === undefined) {
      throw new Error('Expected an institutional market to be configured');
    }
    const institutionalResponse = (totalSupplyValue: string, baseUsdPrice = '1'): MarketSummaryInput => ({
      ...makeResponse(
        institutionalMarket.chainInformation.chainId,
        institutionalMarket.marketAddress,
        [],
        totalSupplyValue,
        baseUsdPrice
      ),
      comet: {
        address: institutionalMarket.marketAddress,
        bulker: institutionalMarket.bulkerAddress,
        rewards: institutionalMarket.rewardsAddress ?? '',
      },
      collateralAssetSymbols: [],
    });
    const response = institutionalResponse('10000000');

    test('uses the whitelisted supply, not the total supplied value from the API', () => {
      // $4M of USDC is whitelisted: 2,000 a day over $4M is 18.25%
      const result = sanitizeMarketSummary(MOCK_MARKETS, response, [StateType.Loading], {
        whitelistedSupply: 4_000_000_000_000n,
        baseScale: 1_000_000n,
      });
      expect(result.supplyRewardsAPR).toEqual(1825n * 10n ** 14n);
    });

    test('shows the rate once whitelisted supply reaches the minimum, while the API total is still under it', () => {
      const staleResponse = institutionalResponse('400000');
      const result = sanitizeMarketSummary(MOCK_MARKETS, staleResponse, [StateType.Loading], {
        whitelistedSupply: 600_000_000_000n,
        baseScale: 1_000_000n,
      });
      // 730,000 / 600,000
      expect(result.supplyRewardsAPR).toEqual((730_000n * 10n ** 18n) / 600_000n);
    });

    test('does not apply a dollar price, so the rate matches the pages that read the price feed', () => {
      // 510,000 USDC is over the 500,000 USDC minimum whatever USDC trades at
      const offPegResponse = institutionalResponse('10000000', '0.95');
      const result = sanitizeMarketSummary(MOCK_MARKETS, offPegResponse, [StateType.Loading], {
        whitelistedSupply: 510_000_000_000n,
        baseScale: 1_000_000n,
      });
      expect(result.supplyRewardsAPR).toEqual((730_000n * 10n ** 18n) / 510_000n);
    });

    test('falls back to the total supplied value without a whitelisted supply read', () => {
      const result = sanitizeMarketSummary(MOCK_MARKETS, response, [StateType.Loading], undefined);
      expect(result.supplyRewardsAPR).toEqual(73n * 10n ** 15n);
    });
  });
});
