import { StaticJsonRpcProvider } from '@ethersproject/providers';
import { ConnectionInfo } from 'ethers/lib/utils';
import { Provider } from 'ethers-multicall';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { Web3 } from '@contexts/Web3Context';
import { getAssetDisplayName, getAssetDisplaySymbol } from '@helpers/assets';
import { adjustCollateralPrice, getBaseAssetDollarPrice, getBaseAssetPriceFeed } from '@helpers/baseAssetPrice';
import { recordCometStateSource } from '@helpers/cometStateSource';
import {
  queryWhitelistedSupply,
  WhitelistedSupply,
  whitelistedSuppliedTokens,
} from '@helpers/institutionalWhitelistedSupply';
import { aprAt, RateModel } from '@helpers/interestRates';
import { shouldKeepCollateralAsset } from '@helpers/legacyCollateral';
import { getCapacity, getCollateralValue, MAX_UINT256, REFRESH_INTERVAL } from '@helpers/numbers';
import { getMarketRewardsAPRs } from '@helpers/rewards';
import CometQuery from '@helpers/sleuth/out/CometQuery.sol/CometQuery.json';
import { Sleuth } from '@helpers/sleuth/sleuth';
import { getSleuthOptions } from '@helpers/sleuth/sleuthOptions';
import {
  CometStateResponse,
  CometWithAccountStateQuery,
  CometWithAccountStateResponse,
  RateModelResponse,
} from '@helpers/sleuth/types';
import { getStETHAccountState, isStETH, isWrappedStETH } from '@helpers/steth';
import { isAccountExpected } from '@helpers/walletStartup';
import { delaysCometRefresh } from '@hooks/useTransactionManager';
import { useVisiblePolling } from '@hooks/useVisiblePolling';
import { useWaiter } from '@hooks/useWaiter';
import {
  CometState,
  CometStateHydrated,
  CometStateNoWallet,
  MarketData,
  MarketDataLoaded,
  MarketDataState,
  ProtocolAndAccountState,
  RewardsState,
  StateType,
  TokenWithAccountState,
  Transaction
} from '@types';


import { queryCometData, sanitizeCollateralAssetName } from './useSelectedMarket';

// The oldest state the app shows, and lets the user act on, when the tab comes back into view.
const MAX_STATE_AGE_ON_RETURN_MS = 300_000; // 5 mins

export function useCometState(
  web3: Web3,
  marketState: MarketDataState,
  transactions: Transaction[],
  rewards: RewardsState
): CometState {
  const [state, setState] = useState<CometState>([StateType.Loading, undefined]);
  // The transactions a refresh waits for. The list keeps its identity until `transactions` changes.
  // A new list on every render makes useWaiter set a new queue and render again without end, and
  // rebuilds refreshData on every render.
  const refreshDelayingTransactions = useMemo(() => transactions.filter(delaysCometRefresh), [transactions]);
  const { waitFor } = useWaiter<Transaction[]>(refreshDelayingTransactions);
  const marketRef = useRef(marketState);
  const accountRef = useRef(web3.read.account);
  accountRef.current = web3.read.account;
  // When the read behind the shown state started
  const stateReadAt = useRef(0);
  // On each return to the tab, states read before this time became too old to show
  const oldestReadAt = useRef(0);
  // Shows loading instead of balances read long before the return, until the next read arrives. The
  // action queue keeps the queued actions and the open amount form meanwhile. While a transaction
  // delays refreshes the state stays, because loading would last as long as the transaction does.
  const dropOldState = () => {
    if (refreshDelayingTransactions.length > 0 || stateReadAt.current >= oldestReadAt.current) return;
    setState([StateType.Loading, undefined]);
  };

  // When network is changed, immediately set state to loading and update the chainIdRef
  useEffect(() => {
    const state: CometState = [StateType.Loading, undefined];
    setState(state);
    marketRef.current = marketState;
  }, [marketState[1]?.marketAddress, marketState[1]?.chainInformation.chainId]);

  const refreshData = useCallback(
    async (account?: string) => {
      const marketStateData = marketState[1];
      const readAt = Date.now();

      if (
        !!marketStateData &&
        web3.read.provider !== undefined &&
        web3.read.chainId === marketStateData?.chainInformation.chainId
      ) {
        let newState: CometState;
        // Read alongside the market so that the boosted rate arrives with the rest of the state.
        // The read never rejects, and gives up after WHITELISTED_SUPPLY_READ_TIMEOUT_MS.
        const whitelistedSupplyRead = queryWhitelistedSupply(web3.read.provider.connection, marketStateData);
        if (account) {
          const [cometResponse, whitelistedSupply] = await Promise.all([
            queryCometDataWithAccount(web3.read.provider.connection, marketStateData, account),
            whitelistedSupplyRead,
          ]);
          newState = formatCometStateHydrated(cometResponse, marketStateData, rewards, whitelistedSupply);
          const ethcallProvider = new Provider(web3.read.provider, marketStateData.chainInformation.chainId);
          await maybeHydrateStEthCollateral(newState, marketStateData, account, ethcallProvider);
        } else {
          const [cometResponse, whitelistedSupply] = await Promise.all([
            queryCometData(web3.read.provider.connection, marketStateData),
            whitelistedSupplyRead,
          ]);
          newState = formatCometStateNoWallet(cometResponse, marketStateData, rewards, whitelistedSupply);
        }
        // The app keeps this state across an account switch until the next read arrives, so it
        // carries the market and account it was read for.
        recordCometStateSource(
          newState,
          { chainId: marketStateData.chainInformation.chainId, cometAddress: marketStateData.marketAddress },
          account
        );

        // Only update state if the market has not changed since the start of this callback
        // We compare to a ref because the `marketState` in the callback can be stale
        const requestedMarketAddress = marketState[1]?.marketAddress;
        if (requestedMarketAddress === marketRef.current[1]?.marketAddress) {
          waitFor(
            (delayingTransactions) => delayingTransactions.length === 0,
            async () => {
              // The update can be held back until transactions settle, and the user can pick
              // another market or account meanwhile, so both are checked again when it is applied.
              // A result held back while the tab was hidden can be too old to show.
              if (
                requestedMarketAddress === marketRef.current[1]?.marketAddress &&
                account === accountRef.current &&
                readAt >= oldestReadAt.current
              ) {
                stateReadAt.current = readAt;
                setState(newState);
              }
            },
            refreshDelayingTransactions
          );
        }
        return true;
      }
    },
    [
      web3.read.chainId,
      web3.read.provider,
      marketState[1]?.marketAddress,
      marketState[1]?.chainInformation.chainId,
      refreshDelayingTransactions,
      rewards
    ]
  );

  const readNow = useVisiblePolling(() => refreshData(web3.read.account), REFRESH_INTERVAL, {
    isSettling: refreshDelayingTransactions.length > 0,
    onReturn: () => {
      oldestReadAt.current = Date.now() - MAX_STATE_AGE_ON_RETURN_MS;
      dropOldState();
    },
  });

  useEffect(() => {
    // A transaction that settles on return no longer delays refreshes
    dropOldState();

    // This part is tricky. On the initial page load, if the user's account details has loaded, then we immediately
    // get the selected market data, cache the sleuth query w/ the account param, and let useCometState re-use
    // the account-specific sleuth query results.
    //
    // But otherwise if the user's account details has not loaded yet (which is almost always going to happen first
    // since loading web3 context is async), then wait a little bit of time (0.5 sec) for the web3 context to load in,
    // before deciding making the sleuth call, ideally with their account as a param.
    // 0.5 seconds is almost always enough (and helps provide the caching we're interested in), and if the web3 context
    // still hasn't loaded in, it's likely the user is simply not logged in.
    //
    // If no account is expected there is nothing to wait for. useSelectedMarketState makes the same query without
    // an account in the same tick, and queryCometData makes it once for both.
    if (web3.read.account || !isAccountExpected(web3.write.status)) {
      readNow();
    } else {
      const timeoutId = setTimeout(readNow, 500);
      // If the account does happen to load in, this effect's dependencies changes, and the timeout is invalidated,
      // which is good to prevent duplicate calls.
      return () => clearInterval(timeoutId);
    }
  }, [web3.read.account, refreshData]);

  /**
   * Hide legacy collateral assets per Comet (Linear COM-18). A removed asset is
   * still shown when the connected user holds a positive collateral balance of it,
   * so existing positions remain visible and withdrawable.
   */
  {
    const market = marketState[1];
    const [, marketStateWithCollaterals] = state;

    if (market && marketStateWithCollaterals) {
      const { chainId } = market.chainInformation;
      const baseSymbol = market.baseAsset.symbol;
      marketStateWithCollaterals.collateralAssets = marketStateWithCollaterals.collateralAssets.filter((asset) => {
        const balance = 'balance' in asset ? (asset.balance as bigint) : 0n;
        return shouldKeepCollateralAsset(chainId, baseSymbol, asset.symbol, balance);
      });
    }
  }

  return state;
}

const QUERY_WITH_ACCOUNT = Sleuth.querySol(CometQuery, { queryFunctionName: 'queryWithAccount' });
export const queryCometDataWithAccount = (
  providerConnection: string | ConnectionInfo,
  market: MarketData | MarketDataLoaded,
  account: string
): Promise<CometWithAccountStateResponse> => {
  const provider = new StaticJsonRpcProvider(providerConnection);
  const sleuth = new Sleuth(provider, getSleuthOptions(market.chainInformation.chainId));

  const nativeTokenToUsdPriceFeed = getBaseAssetPriceFeed(market);

  const wrappedNativeTokenSymbol = `W${market.chainInformation.nativeToken.symbol}`;
  return sleuth.fetch<CometWithAccountStateResponse, CometWithAccountStateQuery>(QUERY_WITH_ACCOUNT, [
    market.marketAddress,
    nativeTokenToUsdPriceFeed,
    account,
    market.bulkerAddress,
    wrappedNativeTokenSymbol,
  ]);
};

type CometAPRs = {
  borrowAPR: bigint;
  earnAPR: bigint;
};

// The APRs at the market's current utilization, from the rate model the Sleuth query returns
const getCometAPRs = ({
  utilization,
  factorScale,
  borrowRateModel,
  supplyRateModel,
}: CometStateResponse | CometWithAccountStateResponse): CometAPRs => {
  const toRateModel = (rateModel: RateModelResponse): RateModel => ({
    kink: rateModel.kink.toBigInt(),
    base: rateModel.perSecondInterestRateBase.toBigInt(),
    slopeLow: rateModel.perSecondInterestRateSlopeLow.toBigInt(),
    slopeHigh: rateModel.perSecondInterestRateSlopeHigh.toBigInt(),
  });

  return {
    borrowAPR: aprAt(utilization.toBigInt(), toRateModel(borrowRateModel), factorScale.toBigInt()),
    earnAPR: aprAt(utilization.toBigInt(), toRateModel(supplyRateModel), factorScale.toBigInt()),
  };
};

const formatCometStateHydrated = (
  cometResponse: CometWithAccountStateResponse,
  market: MarketData | MarketDataLoaded,
  rewards: RewardsState,
  whitelistedSupply: WhitelistedSupply | undefined
): CometStateHydrated => {
  const { borrowAPR, earnAPR } = getCometAPRs(cometResponse);
  const wrappedNativeTokenSymbol = `W${market.chainInformation.nativeToken.symbol}`;

  const collateralAssets: TokenWithAccountState[] = cometResponse.collateralAssets.map((assetInfo) => {
    return {
      address: assetInfo.collateralAsset,
      allowance: assetInfo.symbol === wrappedNativeTokenSymbol ? MAX_UINT256 : assetInfo.allowance.toBigInt(),
      balance: assetInfo.balance.toBigInt(),
      bulkerAllowance:
        assetInfo.symbol === wrappedNativeTokenSymbol ? MAX_UINT256 : assetInfo.bulkerAllowance.toBigInt(),
      walletBalance: assetInfo.walletBalance.toBigInt(),
      priceFeed: assetInfo.priceFeed,
      symbol: getAssetDisplaySymbol(assetInfo.collateralAsset, assetInfo.symbol, market.chainInformation),
      decimals: assetInfo.decimals.toNumber(),
      name: getAssetDisplayName(
        assetInfo.collateralAsset,
        sanitizeCollateralAssetName(assetInfo.name),
        market.chainInformation
      ),
      collateralFactor: assetInfo.collateralFactor.toBigInt(),
      liquidateCollateralFactor: assetInfo.liquidateCollateralFactor.toBigInt(),
      liquidationFactor: assetInfo.liquidationFactor.toBigInt(),
      supplyCap: assetInfo.supplyCap.toBigInt(),
      totalSupply: assetInfo.totalSupply.toBigInt(),
      price: adjustCollateralPrice(
        cometResponse.baseAsset.symbol,
        cometResponse.baseAsset.price.toBigInt(),
        assetInfo.price.toBigInt()
      ),
    };
  });

  const baseAssetDollarPrice = getBaseAssetDollarPrice(cometResponse, market);
  
  const totalBaseSupplyInDollars = (cometResponse.totalSupply.toBigInt() * baseAssetDollarPrice.toBigInt()) /
      10n ** BigInt(cometResponse.baseAsset.decimals.toNumber());

  const totalBaseBorrowInDollars = (cometResponse.totalBorrow.toBigInt() * baseAssetDollarPrice.toBigInt()) /
    10n ** BigInt(cometResponse.baseAsset.decimals.toNumber());

  const state: ProtocolAndAccountState = {
    collateralAssets: collateralAssets,
    totalBaseSupplyUsd: totalBaseSupplyInDollars,
    baseAsset: {
      address: cometResponse.baseAsset.baseAsset,
      symbol: getAssetDisplaySymbol(
        cometResponse.baseAsset.baseAsset,
        cometResponse.baseAsset.symbol,
        market.chainInformation
      ),
      decimals: cometResponse.baseAsset.decimals.toNumber(),
      minBorrow: cometResponse.baseAsset.minBorrow.toBigInt(),
      name: getAssetDisplayName(
        cometResponse.baseAsset.baseAsset,
        cometResponse.baseAsset.name,
        market.chainInformation
      ),
      priceFeed: cometResponse.baseAsset.priceFeed,
      balanceOfComet: cometResponse.baseAsset.balanceOfComet.toBigInt(),
      price: cometResponse.baseAsset.price.toBigInt(),
      baseAssetPriceInDollars: baseAssetDollarPrice.toBigInt(),
      allowance:
        cometResponse.baseAsset.symbol === wrappedNativeTokenSymbol
          ? MAX_UINT256
          : cometResponse.baseAsset.allowance.toBigInt(),
      balance: cometResponse.baseAsset.balance.toBigInt(),
      borrowCapacity: getCapacity(
        'borrow',
        cometResponse.baseAsset.decimals.toNumber(),
        cometResponse.baseAsset.price.toBigInt(),
        cometResponse.baseAsset.symbol,
        collateralAssets
      ),
      bulkerAllowance:
        cometResponse.baseAsset.symbol === wrappedNativeTokenSymbol
          ? MAX_UINT256
          : cometResponse.baseAsset.bulkerAllowance.toBigInt(),
      walletBalance: cometResponse.baseAsset.walletBalance.toBigInt(),
    },
    collateralValue: getCollateralValue(collateralAssets),
    liquidationCapacity: getCapacity(
      'liquidation',
      cometResponse.baseAsset.decimals.toNumber(),
      cometResponse.baseAsset.price.toBigInt(),
      cometResponse.baseAsset.symbol,
      collateralAssets
    ),
    isBulkerAllowed: cometResponse.bulkerAllowance.gt(0),
    borrowAPR,
    earnAPR,
    ...getMarketRewardsAPRs(
      market,
      rewards,
      totalBaseSupplyInDollars,
      totalBaseBorrowInDollars,
      whitelistedSuppliedTokens(whitelistedSupply)
    ),
    isRewardsLoading: rewards[0] === StateType.Loading
  };

  return [StateType.Hydrated, state];
};

const maybeHydrateStEthCollateral = async (
  cometStateFormatted: CometStateHydrated,
  market: MarketData | MarketDataLoaded,
  account: string,
  provider: Provider
): Promise<void> => {
  const extraCollateralAssetsWithAccountState: TokenWithAccountState[] =
    market.chainInformation.unwrappedCollateralAssets !== undefined
      ? await Promise.all(
          cometStateFormatted[1].collateralAssets
            .filter((asset) => market.chainInformation.unwrappedCollateralAssets[asset.address] !== undefined)
            .map(async (asset) => {
              const unwrappedAsset = market.chainInformation.unwrappedCollateralAssets[asset.address];
              if (isWrappedStETH(asset.symbol) && isStETH(unwrappedAsset.symbol)) {
                //The initial values will be updated when we getStEthAccountState
                let tokenWithAccountState: TokenWithAccountState;
                tokenWithAccountState = {
                  ...asset,
                  allowance: asset.allowance,
                  balance: 0n,
                  bulkerAllowance: 0n,
                  walletBalance: 0n,
                };

                tokenWithAccountState = await getStETHAccountState(
                  account,
                  tokenWithAccountState,
                  unwrappedAsset,
                  market.bulkerAddress,
                  provider
                );
                return tokenWithAccountState;
              } else {
                console.error('Unknown handling for extra collateral asset: ', unwrappedAsset);
                return Promise.reject();
              }
            })
        )
      : ([] as TokenWithAccountState[]);
  cometStateFormatted[1].collateralAssets = cometStateFormatted[1].collateralAssets.concat(
    extraCollateralAssetsWithAccountState
  );
};

const formatCometStateNoWallet = (
  cometResponse: CometStateResponse,
  market: MarketData | MarketDataLoaded,
  rewards: RewardsState,
  whitelistedSupply: WhitelistedSupply | undefined
): CometStateNoWallet => {
  const { borrowAPR, earnAPR } = getCometAPRs(cometResponse);
  const baseAssetDollarPrice = getBaseAssetDollarPrice(cometResponse, market);

  const totalBaseSupplyInDollars = (cometResponse.totalSupply.toBigInt() * baseAssetDollarPrice.toBigInt()) /
    10n ** BigInt(cometResponse.baseAsset.decimals.toNumber());

  const totalBaseBorrowInDollars = (cometResponse.totalBorrow.toBigInt() * baseAssetDollarPrice.toBigInt()) /
    10n ** BigInt(cometResponse.baseAsset.decimals.toNumber());

  const state = {
    collateralAssets: cometResponse.collateralAssets.map((assetInfo) => ({
      address: assetInfo.collateralAsset,
      priceFeed: assetInfo.priceFeed,
      symbol: getAssetDisplaySymbol(assetInfo.collateralAsset, assetInfo.symbol, market.chainInformation),
      decimals: assetInfo.decimals.toNumber(),
      name: getAssetDisplayName(
        assetInfo.collateralAsset,
        sanitizeCollateralAssetName(assetInfo.name),
        market.chainInformation
      ),
      collateralFactor: assetInfo.collateralFactor.toBigInt(),
      liquidateCollateralFactor: assetInfo.liquidateCollateralFactor.toBigInt(),
      liquidationFactor: assetInfo.liquidationFactor.toBigInt(),
      supplyCap: assetInfo.supplyCap.toBigInt(),
      totalSupply: assetInfo.totalSupply.toBigInt(),
      price: adjustCollateralPrice(
        cometResponse.baseAsset.symbol,
        cometResponse.baseAsset.price.toBigInt(),
        assetInfo.price.toBigInt()
      ),
    })),
    totalBaseSupplyUsd: totalBaseSupplyInDollars,
    baseAsset: {
      address: cometResponse.baseAsset.baseAsset,
      symbol: getAssetDisplaySymbol(
        cometResponse.baseAsset.baseAsset,
        cometResponse.baseAsset.symbol,
        market.chainInformation
      ),
      decimals: cometResponse.baseAsset.decimals.toNumber(),
      minBorrow: cometResponse.baseAsset.minBorrow.toBigInt(),
      name: getAssetDisplayName(
        cometResponse.baseAsset.baseAsset,
        cometResponse.baseAsset.name,
        market.chainInformation
      ),
      priceFeed: cometResponse.baseAsset.priceFeed,
      balanceOfComet: cometResponse.baseAsset.balanceOfComet.toBigInt(),
      price: cometResponse.baseAsset.price.toBigInt(),
      baseAssetPriceInDollars: baseAssetDollarPrice.toBigInt(),
    },
    borrowAPR,
    earnAPR,
    ...getMarketRewardsAPRs(
      market,
      rewards,
      totalBaseSupplyInDollars,
      totalBaseBorrowInDollars,
      whitelistedSuppliedTokens(whitelistedSupply)
    ),
    isRewardsLoading: rewards[0] === StateType.Loading
  };

  return [StateType.NoWallet, state];
};
