import { useQuery } from '@tanstack/react-query';
import { isMatch } from 'date-fns';
import { getAddress } from 'ethers/lib/utils';
import { useCallback, useContext, useMemo } from 'react';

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
const NO_HISTORY: AggregatedHistoricalSummary[] = [];

export function useMarketsOverviewState(): MarketOverviewState {
  const [marketsStateType, marketsState] = useMarkets();
  const rewardsState = useContext(RewardsStateContext);
  const markets = marketsStateType === StateType.Hydrated ? marketsState.markets : [];
  const institutionalMarkets = markets.filter((market) => market.institutional);

  // Requested without waiting for the market list. Filtering and aggregating in `select` turns a malformed response
  // into a query error, so the table still renders.
  const { data: loadedHistory, isError: isHistoryError } = useQuery({
    queryKey: ['historicalMarketSummaries'],
    queryFn: () => fetchHistoricalMarketSummaries(),
    select: useCallback(
      (summaries: Record<string, unknown>[]) =>
        marketsStateType === StateType.Hydrated
          ? aggregateHistoricalMarketSummaries(marketsState.markets, summaries)
          : undefined,
      [marketsStateType, marketsState]
    ),
    refetchInterval: LATEST_SUMMARY_REFRESH_INTERVAL,
  });
  // A failed refetch keeps the history that loaded before it
  const historicalMarketSummaries = loadedHistory ?? (isHistoryError ? NO_HISTORY : undefined);

  const { data: whitelistedSupplies } = useQuery({
    queryKey: [
      'institutionalWhitelistedSupplies',
      ...institutionalMarkets.map((market) => `${market.chainInformation.chainId}:${market.marketAddress}`),
    ],
    queryFn: () => queryWhitelistedSupplies(institutionalMarkets),
    refetchInterval: LATEST_SUMMARY_REFRESH_INTERVAL,
    enabled: marketsStateType === StateType.Hydrated,
  });

  return useMemo((): MarketOverviewState => {
    if (marketsStateType !== StateType.Hydrated || whitelistedSupplies === undefined) {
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

const fetchHistoricalMarketSummaries = async (includeTestnets = false): Promise<Record<string, unknown>[]> => {
  const response = await fetch(getHistoricalMarketSummaryEndpoint(includeTestnets));

  if (!response.ok) {
    throw new Error(`Historical market summary request failed with status ${response.status}`);
  }

  return response.json();
};

/**
 * Sums the listed markets' history by date.
 * @throws when the response is malformed, or has a date or totals that the chart cannot draw
 */
const aggregateHistoricalMarketSummaries = (
  markets: MarketData[],
  historicalMarketSummaries: Record<string, unknown>[]
): AggregatedHistoricalSummary[] => {
  const sanitizedHistoricalMarketSummaries = historicalMarketSummaries
    .map((marketSummary) => convertApiResponse(marketSummary) as LatestMarketSummaryResponse)
    .filter(({ chainId, comet }) => getMarket(markets, chainId, comet.address))
    .map((marketSummary) => sanitizeMarketSummary(markets, marketSummary));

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

  if (aggregatedHistoricalSummaries.some(({ date }) => !isMatch(date, 'yyyy-MM-dd'))) {
    throw new Error('Historical market summary has an invalid date');
  }
  // The chart scales its bars to the highest collateral total
  if (
    aggregatedHistoricalSummaries.length > 0 &&
    aggregatedHistoricalSummaries.every(({ totalCollateralValue }) => totalCollateralValue <= 0n)
  ) {
    throw new Error('Historical market summary has no collateral value');
  }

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
