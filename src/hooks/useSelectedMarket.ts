import { StaticJsonRpcProvider } from '@ethersproject/providers';
import { ConnectionInfo } from 'ethers/lib/utils';
import { setMulticallAddress } from 'ethers-multicall';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router';

import type { Web3 } from '@contexts/Web3Context';
import { getAssetDisplayName, getAssetDisplaySymbol } from '@helpers/assets';
import { MARKET_KEY_DELIMITER, MARKET_LOCAL_STORAGE_KEY } from '@helpers/constants';
import { isLegacyCollateral } from '@helpers/legacyCollateral';
import { V2_MARKET, areSameMarket, getMarket, isV2Market, marketKey } from '@helpers/markets';
import { REFRESH_INTERVAL } from '@helpers/numbers';
import CometQuery from '@helpers/sleuth/out/CometQuery.sol/CometQuery.json';
import { Sleuth } from '@helpers/sleuth/sleuth';
import { getSleuthOptions } from '@helpers/sleuth/sleuthOptions';
import { CometStateQuery, CometStateResponse } from '@helpers/sleuth/types';
import { useMarkets } from '@hooks/useMarkets';
import {
  MarketData,
  MarketDataLoaded,
  MarketDataState,
  StateType,
  SelectedMarketData,
  MarketDataHydrated,
} from '@types';

// Ethers-multicall doesn't directly support certain chains,
// so you'll have to tell it the address of a multicall contract
// it can use for those chains
// EX: https://goerli.basescan.org/address/0xcA11bde05977b3631167028862bE2a173976CA11#code
setMulticallAddress(43113, '0x3D015943d2780fE97FE3f69C97edA2CCC094f78c');
setMulticallAddress(420, '0xcA11bde05977b3631167028862bE2a173976CA11');
setMulticallAddress(421613, '0xcA11bde05977b3631167028862bE2a173976CA11');
setMulticallAddress(42161, '0xcA11bde05977b3631167028862bE2a173976CA11');
setMulticallAddress(8453, '0xcA11bde05977b3631167028862bE2a173976CA11');
setMulticallAddress(84531, '0xcA11bde05977b3631167028862bE2a173976CA11');
setMulticallAddress(59140, '0xcA11bde05977b3631167028862bE2a173976CA11');
setMulticallAddress(534352, '0xcA11bde05977b3631167028862bE2a173976CA11');
setMulticallAddress(10, '0xcA11bde05977b3631167028862bE2a173976CA11');
setMulticallAddress(11155111, '0xcA11bde05977b3631167028862bE2a173976CA11');
setMulticallAddress(5000, '0xcA11bde05977b3631167028862bE2a173976CA11');
setMulticallAddress(59144, '0xcA11bde05977b3631167028862bE2a173976CA11');
setMulticallAddress(130, '0xcA11bde05977b3631167028862bE2a173976CA11');
setMulticallAddress(2020, '0xcA11bde05977b3631167028862bE2a173976CA11');

/**
 * Gets the selected market from the query params or local storage and
 * fetches the market data from the Comet contract.
 * @param web3
 * @returns
 */
export function useSelectedMarketState(web3: Web3): SelectedMarketData {
  const location = useLocation();
  const [marketsStateType, marketsState] = useMarkets();
  // Undefined until the market list loads; the hydrated list keeps its reference between renders
  const markets = marketsStateType === StateType.Hydrated ? marketsState.markets : undefined;

  // Most routes use <route>/?market=<marketId> to select a market
  const [searchParams, setSearchParams] = useSearchParams();

  // The markets/:marketId route has a react router param for the marketId
  const { marketId } = useParams();
  const navigate = useNavigate();

  const [state, setState] = useState<MarketDataState>([StateType.Loading, undefined]);
  const [isError, setIsError] = useState(false);
  const marketRef = useRef('');

  const findListedMarket = (requested: MarketData | MarketDataLoaded) =>
    markets?.find(
      (market) => market.hasPinnedDeployment === requested.hasPinnedDeployment && areSameMarket(market, requested),
    );

  // A refresh must clear the selection for writes before effects or pending reads run.
  const selected = state[1];
  const listed = selected && findListedMarket(selected);
  const canUseMarket = listed !== undefined && (listed.hasPinnedDeployment ?? isV2Market(listed));

  const selectMarket = useCallback(
    async (requestedMarket: MarketData) => {
      // Resolve the selection from the list even when a caller has kept an older object.
      const desiredMarket = findListedMarket(requestedMarket);
      if (!desiredMarket) return;
      const isMarketsPage = location.pathname.startsWith('/markets');
      const isRewardsPage = location.pathname.startsWith('/rewards');
      const hasMarketQueryParam = searchParams.has('market');

      // On the /markets page, don't set the market query param
      if (!isMarketsPage && !isRewardsPage) {
        // Force update the market query parameter
        const newSearchParams = new URLSearchParams(searchParams);
        newSearchParams.set('market', shortMarketKey(desiredMarket));

        setSearchParams(newSearchParams, { replace: true });
      } else if (isMarketsPage && hasMarketQueryParam) {
        // Instead of updating query param, navigate to /markets/:marketId.
        const existingSearchParams = new URLSearchParams(searchParams);
        existingSearchParams.delete('market');

        navigate(`/markets/${shortMarketKey(desiredMarket)}?${existingSearchParams.toString()}`, { replace: true });
      }

      if (desiredMarket.hasPinnedDeployment === false) {
        marketRef.current = '';
        setIsError(false);
        setState([StateType.Loading, desiredMarket]);
        return;
      }

      const [, currentMarket] = state;
      // if we've already selected the desired market, only take the statuses from the refreshed market list
      if (canUseMarket && currentMarket !== undefined && areSameMarket(currentMarket, desiredMarket)) {
        const { status, collaterals } = desiredMarket;
        if (status !== currentMarket.status || collaterals !== currentMarket.collaterals) {
          setState([state[0], { ...currentMarket, status, collaterals }] as MarketDataState);
        }
        return;
      }

      const switched = await web3.switchReadNetwork(desiredMarket.chainInformation.chainId);

      if (switched) {
        setState([StateType.Loading, desiredMarket]);
        setIsError(false);
        // A broken market isn't remembered, so the next visit doesn't open it again
        if (desiredMarket.status !== 'error') {
          window.localStorage.setItem(MARKET_LOCAL_STORAGE_KEY, marketKey(desiredMarket));
        }

        marketRef.current = marketKey(desiredMarket);
      }
    },
    [location.pathname, state[1], web3.switchReadNetwork, markets, canUseMarket],
  );

  const selectMarketByAddress = useCallback(
    async (chainId: number, comet: string) => {
      const market = getMarket(markets ?? [], chainId, comet);
      if (market !== undefined) {
        selectMarket(market);
      }
    },
    [selectMarket, markets],
  );

  useEffect(() => {
    // Markets come from the market list; until it loads the selected market stays in the loading state
    if (marketsStateType !== StateType.Hydrated) return;

    const urlMarket = marketId ?? searchParams.get('market');
    const maybePreferredMarket = urlMarket ?? window.localStorage.getItem(MARKET_LOCAL_STORAGE_KEY) ?? undefined;
    const market = parseMarketKeyOrDefault(marketsState.markets, marketsState.defaultMarket, maybePreferredMarket);

    // If the selected market disappears, keep its URL and block writes until it returns.
    if (selected && !canUseMarket && urlMarket && shortMarketKey(market) !== urlMarket.toLowerCase()) return;

    // A remembered market can break later: then the default market opens instead. A market from the URL still opens
    selectMarket(urlMarket == null && market.status === 'error' ? marketsState.defaultMarket : market);
  }, [location.pathname, markets]);

  const getData = useCallback(async () => {
    const [stateType, market] = state;
    if (
      canUseMarket &&
      market !== undefined &&
      web3.read.chainId === market.chainInformation.chainId &&
      web3.read.provider !== undefined &&
      stateType === StateType.Loading
    ) {
      try {
        const [hydratedType, hydratedMarket] = await getState(web3.read.provider.connection, market);
        // Only update state if market key has not changed since the start of this callback
        // We compare to a ref because the `market` in the callback can be stale
        if (marketKey(market) === marketRef.current) {
          // The market list may have refreshed the statuses while this request ran
          setState(([, latest]) => [
            hydratedType,
            { ...hydratedMarket, status: latest?.status, collaterals: latest?.collaterals },
          ]);
          setIsError(false);
        }
      } catch (e) {
        console.error('Error fetching selected market data: ', e);
        if (marketKey(market) === marketRef.current) {
          setIsError(true);
        }
      }
    }
  }, [
    web3.read.chainId,
    web3.read.provider,
    state[1]?.marketAddress,
    state[1]?.chainInformation.chainId,
    canUseMarket,
  ]);

  useEffect(() => {
    getData();
  }, [web3.read.chainId, getData]);

  // Keep retrying while the market data request fails
  useEffect(() => {
    if (!isError) return;
    const intervalId = setInterval(getData, REFRESH_INTERVAL);
    return () => clearInterval(intervalId);
  }, [isError, getData]);

  return {
    selectMarket,
    selectMarketByAddress,
    selectedMarket: canUseMarket ? state : [StateType.Loading, undefined],
    readOnlyMarket: canUseMarket ? undefined : selected,
  };
}

const QUERY = Sleuth.querySol(CometQuery, { queryFunctionName: 'query' });

// A caller joins a query only if it started this recently, so that it never takes an old answer for a
// fresh one, as when the tab was suspended while the query was in flight.
const MAX_SHARED_QUERY_AGE_MS = 1_000;
const queriesInFlight = new Map<string, { startedAt: number; response: Promise<CometStateResponse> }>();

/**
 * Reads a market without an account. Callers that ask for the same market at the same time share one
 * query. An answer or a failure is never kept for a later caller.
 */
export const queryCometData = (
  providerConnection: string | ConnectionInfo,
  market: MarketData | MarketDataLoaded,
): Promise<CometStateResponse> => {
  let nativeTokenToUsdPriceFeed = market.chainInformation.extraPriceFeeds.nativeTokenToUsd;
  const baseAssetSymbol = market.baseAsset.symbol;
  if (
    market.chainInformation.extraPriceFeeds.otherBaseTokensToUsd &&
    market.chainInformation.extraPriceFeeds.otherBaseTokensToUsd[baseAssetSymbol]
  ) {
    nativeTokenToUsdPriceFeed = market.chainInformation.extraPriceFeeds.otherBaseTokensToUsd[baseAssetSymbol];
  }

  const url = typeof providerConnection === 'string' ? providerConnection : providerConnection.url;
  const key = [url, market.marketAddress, nativeTokenToUsdPriceFeed].join(' ');
  const shared = queriesInFlight.get(key);
  if (shared && Date.now() - shared.startedAt < MAX_SHARED_QUERY_AGE_MS) return shared.response;

  const query = {
    startedAt: Date.now(),
    response: fetchCometData(providerConnection, market, nativeTokenToUsdPriceFeed),
  };
  queriesInFlight.set(key, query);
  const forget = () => {
    if (queriesInFlight.get(key) === query) queriesInFlight.delete(key);
  };
  query.response.then(forget, forget);
  return query.response;
};

const fetchCometData = async (
  providerConnection: string | ConnectionInfo,
  market: MarketData | MarketDataLoaded,
  nativeTokenToUsdPriceFeed: string,
): Promise<CometStateResponse> => {
  const provider = new StaticJsonRpcProvider(providerConnection);
  const sleuth = new Sleuth(provider, getSleuthOptions(market.chainInformation.chainId));

  return sleuth.fetch<CometStateResponse, CometStateQuery>(QUERY, [market.marketAddress, nativeTokenToUsdPriceFeed]);
};

const getState = async (
  providerConnection: string | ConnectionInfo,
  market: MarketData | MarketDataLoaded,
): Promise<MarketDataHydrated> => {
  if (isV2Market(market)) {
    return [StateType.Hydrated, market];
  }

  const cometResponse = await queryCometData(providerConnection, market);

  // Hide legacy collateral assets per Comet (Linear COM-18). This is the market-level
  // list shown in the collateral table and supply options; the keep-if-held case for
  // withdrawals is handled in useCometState.
  const visibleCollateralAssets = cometResponse.collateralAssets.filter(
    (assetInfo) =>
      !isLegacyCollateral(
        market.chainInformation.chainId,
        market.baseAsset.symbol,
        getAssetDisplaySymbol(assetInfo.collateralAsset, assetInfo.symbol, market.chainInformation),
      ),
  );

  const marketDataLoaded: MarketDataLoaded = {
    ...market,
    baseAsset: {
      address: cometResponse.baseAsset.baseAsset,
      symbol: getAssetDisplaySymbol(
        cometResponse.baseAsset.baseAsset,
        cometResponse.baseAsset.symbol,
        market.chainInformation,
      ),
      decimals: cometResponse.baseAsset.decimals.toNumber(),
      minBorrow: cometResponse.baseAsset.minBorrow.toBigInt(),
      name: getAssetDisplayName(
        cometResponse.baseAsset.baseAsset,
        cometResponse.baseAsset.name,
        market.chainInformation,
      ),
      priceFeed: cometResponse.baseAsset.priceFeed,
    },
    baseMinForRewards: cometResponse.baseMinForRewards.toBigInt(),
    baseTrackingBorrowSpeed: cometResponse.baseTrackingBorrowSpeed.toBigInt(),
    baseTrackingSupplySpeed: cometResponse.baseTrackingSupplySpeed.toBigInt(),
    collateralAssets: visibleCollateralAssets.map((assetInfo) => ({
      address: assetInfo.collateralAsset,
      priceFeed: assetInfo.priceFeed,
      symbol: getAssetDisplaySymbol(assetInfo.collateralAsset, assetInfo.symbol, market.chainInformation),
      decimals: assetInfo.decimals.toNumber(),
      name: getAssetDisplayName(
        assetInfo.collateralAsset,
        sanitizeCollateralAssetName(assetInfo.name),
        market.chainInformation,
      ),
      collateralFactor: assetInfo.collateralFactor.toBigInt(),
      liquidateCollateralFactor: assetInfo.liquidateCollateralFactor.toBigInt(),
      liquidationFactor: assetInfo.liquidationFactor.toBigInt(),
      supplyCap: assetInfo.supplyCap.toBigInt(),
    })),
    trackingIndexScale: cometResponse.trackingIndexScale.toBigInt(),
    type: 'MarketDataLoaded',
  };

  return [StateType.Hydrated, marketDataLoaded];
};

export function sanitizeCollateralAssetName(name: string) {
  if (name === 'ChainLink Token') {
    return 'Chainlink';
  } else if (name === 'Wrapped BTC') {
    return 'Wrapped Bitcoin';
  }
  return name;
}

export function shortMarketKey(market: MarketData | MarketDataLoaded): string {
  if (market.baseAsset.symbol === V2_MARKET.baseAsset.symbol) {
    return 'v2';
  }
  // Markets with a slug override are referred to by it (e.g. 'usdc-institutional-mainnet'), while
  // markets with a wrapped base asset are referred to in terms of the wrapped asset (e.g. 'WETH' or 'WMATIC').
  const marketName =
    market.slug ??
    (market.baseAsset.isWrapped ? `w${market.baseAsset.symbol.toLowerCase()}` : market.baseAsset.symbol.toLowerCase());
  return [marketName, market.chainInformation.key.toLowerCase()].join('-');
}

export function parseMarketKeyOrDefault(
  markets: MarketData[],
  defaultData: MarketData,
  marketKey?: string | null,
): MarketData {
  if (marketKey === undefined || marketKey === null) {
    // No market key was found, e.g. if the user visits app.compound.xyz for the first time.
    return defaultData;
  }

  // The base asset part is matched greedily so slugs may themselves contain hyphens,
  // e.g. 'usdc-institutional-mainnet' parses as 'usdc-institutional' on 'mainnet'.
  const maybeShorthandMatch = marketKey.match(new RegExp('^([₮0-9a-zA-Z.-]+)-([₮0-9a-zA-Z]+)$'));
  if (maybeShorthandMatch !== null) {
    // Matches a market key like 'usdc-mainnet'
    const [, baseAssetSymbol, networkName] = maybeShorthandMatch;
    const maybeMarketFromShorthand = markets.find((market: MarketData) => {
      if (market.chainInformation.key.toLowerCase() !== networkName.toLowerCase()) {
        return false;
      }
      // A slug override is the market's only shorthand identity
      if (market.slug !== undefined) {
        return market.slug.toLowerCase() === baseAssetSymbol.toLowerCase();
      }
      return (
        (!market.baseAsset.isWrapped && market.baseAsset.symbol.toLowerCase() === baseAssetSymbol.toLowerCase()) ||
        (market.baseAsset.isWrapped && `w${market.baseAsset.symbol}`.toLowerCase() === baseAssetSymbol.toLowerCase())
      );
    });

    if (maybeMarketFromShorthand) {
      return maybeMarketFromShorthand;
    }
  } else if (marketKey === 'v2') {
    return V2_MARKET;
  } else {
    // Matches a market key like '1_USDC_0xc3d688B66703497DAA19211EEdff47f25384cdc3';
    const [chainId, baseAssetSymbol, marketAddress] = marketKey.split(MARKET_KEY_DELIMITER);

    const maybeMarket = markets.find(
      (market: MarketData) =>
        market.chainInformation.chainId === Number(chainId) &&
        market.baseAsset.symbol === baseAssetSymbol &&
        market.marketAddress === marketAddress,
    );

    if (maybeMarket) {
      return maybeMarket;
    }
  }

  console.warn(`Unknown market from query param: ${marketKey} -- Returning default market data`);
  return defaultData;
}

export function parseMarketKey(markets: MarketData[], marketKey: string): MarketData | undefined {
  const [chainId, baseAssetSymbol, marketAddress] = marketKey.split(MARKET_KEY_DELIMITER);

  const supportedMarket = markets.find(
    (market: MarketData) =>
      market.chainInformation.chainId === Number(chainId) &&
      market.baseAsset.symbol === baseAssetSymbol &&
      market.marketAddress === marketAddress,
  );

  return supportedMarket;
}
