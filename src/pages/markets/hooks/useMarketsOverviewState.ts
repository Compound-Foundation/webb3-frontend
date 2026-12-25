import { useQuery } from '@tanstack/react-query';
import { getAddress } from 'ethers/lib/utils';
import { useContext, useMemo } from 'react';

import RewardsStateContext from '@contexts/RewardsStateContext';
import { isNonStablecoinMarket } from '@helpers/baseAssetPrice';
import { convertApiResponse } from '@helpers/functions';
import {
  queryWhitelistedSupply,
  WhitelistedSupply,
  whitelistedSuppliedTokens,
} from '@helpers/institutionalWhitelistedSupply';
import { filterLegacyCollateralSymbols } from '@helpers/legacyCollateral';
import { getMarket, getMarketDescriptors } from '@helpers/markets';
import { BASE_FACTOR, FACTOR_PRECISION, PRICE_PRECISION } from '@helpers/numbers';
import { getMarketRewardsAPRs } from '@helpers/rewards';
import { getHistoricalMarketSummaryEndpoint } from '@helpers/urls';
import { useMarkets } from '@hooks/useMarkets';
import {
  AggregatedHistoricalSummary,
  LatestMarketSummaryResponse,
  MarketData,
  MarketOverviewState,
  MarketSummary,
  RewardsState,
  StateType,
} from '@types';

const LATEST_SUMMARY_REFRESH_INTERVAL = 1000 * 60 * 10; // 10 minutes

export function useMarketsOverviewState(): MarketOverviewState {
  const [marketsStateType, marketsState] = useMarkets();
  const rewardsState = useContext(RewardsStateContext);
  const markets = marketsStateType === StateType.Hydrated ? marketsState.markets : [];
  const institutionalMarkets = markets.filter((market) => market.institutional);

  const { data: historicalMarketSummaries } = useQuery({
    queryKey: ['historicalMarketSummaries'],
    queryFn: () => getHistoricalMarketSummaries(markets),
    refetchInterval: LATEST_SUMMARY_REFRESH_INTERVAL,
    staleTime: LATEST_SUMMARY_REFRESH_INTERVAL,
    enabled: marketsStateType === StateType.Hydrated,
  });

  const { data: whitelistedSupplies } = useQuery({
    queryKey: [
      'institutionalWhitelistedSupplies',
      ...institutionalMarkets.map((market) => `${market.chainInformation.chainId}:${market.marketAddress}`),
    ],
    queryFn: () => queryWhitelistedSupplies(institutionalMarkets),
    refetchInterval: LATEST_SUMMARY_REFRESH_INTERVAL,
    // A failed read is cached as undefined, not as an error, so it must stay stale for focus to retry it
    staleTime: ({ state: { data } }) =>
      data !== undefined && [...data.values()].includes(undefined) ? 0 : LATEST_SUMMARY_REFRESH_INTERVAL,
    enabled: marketsStateType === StateType.Hydrated,
  });

  return useMemo((): MarketOverviewState => {
    if (
      marketsStateType !== StateType.Hydrated ||
      historicalMarketSummaries === undefined ||
      whitelistedSupplies === undefined
    ) {
      return [StateType.Loading];
    }

    const latestMarketSummaries = marketsState.summaries.map((marketSummary) =>
      sanitizeMarketSummary(
        marketsState.markets,
        marketSummary,
        rewardsState,
        whitelistedSupplies.get(marketSummary.comet.address.toLowerCase())
      )
    );

    return [StateType.Hydrated, { latestMarketSummaries, historicalMarketSummaries }];
  }, [marketsStateType, marketsState, rewardsState, historicalMarketSummaries, whitelistedSupplies]);
}

const getHistoricalMarketSummaries = async (
  markets: MarketData[],
  includeTestnets = false
): Promise<AggregatedHistoricalSummary[]> => {
  const historicalMarketSummariesResponse = await fetch(getHistoricalMarketSummaryEndpoint(includeTestnets));
  const historicalMarketSummaries = await historicalMarketSummariesResponse.json();
  const sanitizedHistoricalMarketSummaries: MarketSummary[] = historicalMarketSummaries
    .map(convertApiResponse)
    .filter(({ chainId, comet }: LatestMarketSummaryResponse) => getMarket(markets, chainId, comet.address))
    .map((marketSummary: LatestMarketSummaryResponse) => sanitizeMarketSummary(markets, marketSummary));

  // Aggregate historical summaries by date
  const aggregatedHistoricalSummaries = sanitizedHistoricalMarketSummaries.reduce<AggregatedHistoricalSummary[]>(
    (acc, marketSummary) => {
      const existingSummary = acc.find((summary) => summary.date === marketSummary.date);

      if (existingSummary) {
        existingSummary.totalBorrowValue += marketSummary.totalBorrowValue;
        existingSummary.totalSupplyValue += marketSummary.totalSupplyValue;
        existingSummary.totalCollateralValue += marketSummary.totalCollateralValue;
      } else {
        acc.push({
          date: marketSummary.date,
          totalBorrowValue: marketSummary.totalBorrowValue,
          totalSupplyValue: marketSummary.totalSupplyValue,
          totalCollateralValue: marketSummary.totalCollateralValue,
        });
      }

      return acc;
    },
    []
  );

  return aggregatedHistoricalSummaries;
};

/**
 * Reads the whitelisted supply of each institutional market, one RPC call a market, on the
 * market's own chain. The reads never reject, and each gives up after
 * WHITELISTED_SUPPLY_READ_TIMEOUT_MS.
 * @returns the whitelisted supply by lowercased market address; undefined for a market whose read
 * failed
 */
const queryWhitelistedSupplies = async (
  institutionalMarkets: MarketData[]
): Promise<Map<string, WhitelistedSupply | undefined>> => {
  const whitelistedSupplies = await Promise.all(
    institutionalMarkets.map((market) => queryWhitelistedSupply(market.chainInformation.url, market))
  );
  return new Map(
    institutionalMarkets.map((market, index) => [market.marketAddress.toLowerCase(), whitelistedSupplies[index]])
  );
};

/**
 * Sanitize the values we get back from the API to a form that is more consistent
 * with the rest of the app.
 * 1. Convert all numbers to BigInts (except timestamp)
 * 2. Use USD values of each asset amount field with a base of PRICE_SCALE
 *
 * @param markets
 * @param marketSummary
 * @param marketRewards
 * @param whitelistedSupply the market's whitelisted supply, for an institutional market
 * @returns
 */
export const sanitizeMarketSummary = (
  markets: MarketData[],
  marketSummary: LatestMarketSummaryResponse,
  marketRewards?: RewardsState,
  whitelistedSupply?: WhitelistedSupply
): MarketSummary => {
  const baseUsdPrice = BigInt(Math.floor(Number(marketSummary.baseUsdPrice ?? 0) * 10 ** PRICE_PRECISION));
  const borrowAPR = BigInt(Math.floor(Number(marketSummary.borrowApr ?? 0) * 10 ** FACTOR_PRECISION));
  const supplyAPR = BigInt(Math.floor(Number(marketSummary.supplyApr ?? 0) * 10 ** FACTOR_PRECISION));

  // Comet prices non-native markets in USD terms already. Thus, the API returns
  // USD values already for non-native markets. For the native token markets,
  // we need to convert the values to USD.
  const [baseAsset] = getMarketDescriptors(markets, marketSummary.comet.address, marketSummary.chainId);
  const isNativeAssetMarket = isNonStablecoinMarket(baseAsset);
  const usdPrice = isNativeAssetMarket ? baseUsdPrice : BigInt(10 ** PRICE_PRECISION);

  const totalBorrowValue = BigInt(Math.floor(Number(marketSummary.totalBorrowValue ?? 0) * 10 ** FACTOR_PRECISION));
  const totalBorrowValueInDollars = (totalBorrowValue * usdPrice) / BASE_FACTOR;

  const totalSupplyValue = BigInt(Math.floor(Number(marketSummary.totalSupplyValue ?? 0) * 10 ** FACTOR_PRECISION));
  const totalSupplyValueInDollars = (totalSupplyValue * usdPrice) / BASE_FACTOR;

  const totalCollateralValue = BigInt(Math.floor(Number(marketSummary.totalCollateralValue ?? 0) * 10 ** FACTOR_PRECISION));
  const totalCollateralValueInDollars = (totalCollateralValue * usdPrice) / BASE_FACTOR;

  const utilization = BigInt(marketSummary.utilization ?? 0);

  const market = getMarket(markets, marketSummary.chainId, marketSummary.comet.address);

  return {
    chainId: marketSummary.chainId,
    comet: {
      address: getAddress(marketSummary.comet.address),
    },
    totalBorrowValue: totalBorrowValueInDollars,
    totalSupplyValue: totalSupplyValueInDollars,
    totalCollateralValue: totalCollateralValueInDollars,
    utilization: utilization,
    timestamp: marketSummary.timestamp,
    date: marketSummary.date,
    collateralAssetSymbols: filterLegacyCollateralSymbols(
      marketSummary.chainId,
      baseAsset,
      marketSummary.collateralAssetSymbols ?? []
    ),
    borrowAPR: borrowAPR,
    supplyAPR: supplyAPR,
    status: marketSummary.status,
    errorCollateralSymbols: (marketSummary.collaterals ?? [])
      .filter((collateral) => collateral.status === 'error')
      .map((collateral) => collateral.symbol),
    ...((() => {
      if (!market || !marketRewards) {
        return {
          borrowRewardsAPR: 0n,
          supplyRewardsAPR: 0n,
        };
      }

      return getMarketRewardsAPRs(
        market,
        marketRewards,
        totalSupplyValueInDollars,
        totalBorrowValueInDollars,
        whitelistedSuppliedTokens(whitelistedSupply)
      );
    })()),
    isRewardsLoading: !!market?.rewardsOverwrite && marketRewards?.[0] === StateType.Loading,
  };
};
