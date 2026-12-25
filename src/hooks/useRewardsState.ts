import { getAddress } from 'ethers/lib/utils';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { Web3 } from '@contexts/Web3Context';
import { convertApiResponse } from '@helpers/functions';
import { getMarketsByNetwork } from '@helpers/markets';
import { PRICE_PRECISION, REWARDS_API_CACHE_WINDOW, REWARDS_API_REFRESH_INTERVAL } from '@helpers/numbers';
import { getAccountRewardsStateEndpoint, getMarketRewardsStateEndpoint } from '@helpers/urls';
import { useMarkets } from '@hooks/useMarkets';
import { useVisiblePolling } from '@hooks/useVisiblePolling';
import {
  AccountRewardsState,
  MarketsByNetwork,
  MarketData,
  RewardsState,
  RewardsTokenState,
  StateType,
  ChainInformation,
  Transaction,
} from '@types';

type RewardsStateResponse = {
  chainId: number;
  baseAsset: {
    address: string;
    decimals: number;
    minBorrow: string;
    description: string;
    priceFeed: string;
    symbol: string;
  };
  comet: {
    address: string;
  };
  cometRewards: {
    address: string;
  };
  rewardAsset: { address: string; decimals: number; description: string; price: string; symbol: string };
};

type RewardsWithAccountStateResponse = RewardsStateResponse & {
  amountOwed: string;
  borrowBalance: string;
  supplyBalance: string;
  walletBalance: string;
};

type MarketsWithPriceFeeds = [
  string, // chainId
  {
    chainInformation: ChainInformation;
    markets: MarketData[];
  }
][];

// The read right after a transaction settles can return the rewards from before it, so they are read
// once more when the API's answer from that time has expired.
const FOLLOW_UP_DELAY_MS = REWARDS_API_CACHE_WINDOW + 60_000;

function areRewardsSupported(chainInformation: ChainInformation) {
  return chainInformation.extraPriceFeeds.rewards && Object.keys(chainInformation.extraPriceFeeds.rewards).length > 0;
}

type Rewards = {
  rewardsState: RewardsState;
  /** Reads the rewards again if they are old enough for the API to have newer ones. */
  refreshOldRewards: () => void;
};

export function useRewardsState(web3: Web3, transactions: Transaction[]): Rewards {
  const [state, setState] = useState<RewardsState>([StateType.Loading]);
  const maybeAccount = web3.write.account;
  const accountRef = useRef(maybeAccount);
  const [marketsStateType, marketsState] = useMarkets();
  const marketsLoading = marketsStateType === StateType.Loading;
  // Undefined until the market list loads; the hydrated list keeps its reference between renders
  const markets = marketsStateType === StateType.Hydrated ? marketsState.markets : undefined;

  const marketsByNetwork = useMemo(() => getMarketsByNetwork(markets ?? []), [markets]);

  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    accountRef.current = maybeAccount;

    // @dev we delay the initial refresh so to wait for connected wallet to be ready
    // otherwise refreshData() is triggered twice on a connected wallet, once with an undefined account
    const timeoutId = setTimeout(() => {
      readNow();
    }, 1000);

    return () => clearTimeout(timeoutId);
    // re-trigger when maybeAccount changes -- so during wallet disconnect/connect we refresh the rewards
    // and once the market list has loaded
  }, [maybeAccount, marketsLoading]);

  const refreshData = useCallback(async () => {
    // Rewards are grouped by the networks of the markets, so wait for the market list
    if (marketsLoading) {
      return;
    }

    const currentAccount = accountRef.current;
    if (currentAccount === undefined && stateRef.current[0] === StateType.NoWallet && stateRef.current[1]?.length) {
      // If the user has no wallet connect and we already loaded the market state then
      // we should not be doing a refresh since nothing should change. After a failed load
      // the list is empty, and is read again.
      return;
    }

    try {
      const updatedState: RewardsState = await getState(marketsByNetwork, currentAccount);
      if (currentAccount === accountRef.current) {
        setState(updatedState);
      }
      return true;
    } catch (error) {
      console.error('[useRewardsState] Failed to refresh rewards state:', error);

      if (currentAccount === accountRef.current) {
        setState((prevState) =>
          prevState[0] === StateType.Loading
            ? [currentAccount === undefined ? StateType.NoWallet : StateType.Hydrated, []]
            : prevState
        );
      }
      return false;
    }
  }, [marketsByNetwork, marketsLoading]);

  const readNow = useVisiblePolling(refreshData, REWARDS_API_REFRESH_INTERVAL, {
    isSettling: transactions.length > 0,
    onReturn: () => readFollowUp(),
    retriesEveryRead: true,
  });

  const followUpId = useRef<ReturnType<typeof setTimeout>>();
  const isFollowUpDue = useRef(false);
  // The account whose transactions are pending, so that a switch does not count as settling them.
  const pendingAccount = useRef<string>();

  const readFollowUp = () => {
    if (!isFollowUpDue.current || document.visibilityState === 'hidden') return;
    isFollowUpDue.current = false;
    // A read from after the API's answer expired, such as on opening the dropdown, will do.
    readNow(FOLLOW_UP_DELAY_MS - REWARDS_API_CACHE_WINDOW);
  };

  const cancelFollowUp = () => {
    clearTimeout(followUpId.current);
    isFollowUpDue.current = false;
  };

  // The switch to another account reads that account's rewards itself.
  useEffect(() => cancelFollowUp, [maybeAccount]);

  useEffect(() => {
    // Trigger an auto refresh only when pending transactions goes back to 0
    // If there are multiple pending, we are probably fine to wait until the
    // last transaction finishes
    if (stateRef.current[0] !== StateType.Loading && transactions.length === 0) {
      readNow();
    }

    if (transactions.length > 0) {
      pendingAccount.current = maybeAccount;
      return;
    }
    if (maybeAccount !== undefined && pendingAccount.current === maybeAccount) {
      cancelFollowUp();
      followUpId.current = setTimeout(() => {
        isFollowUpDue.current = true;
        readFollowUp();
      }, FOLLOW_UP_DELAY_MS);
    }
    pendingAccount.current = undefined;
  }, [transactions]);

  const refreshOldRewards = useCallback(() => readNow(REWARDS_API_CACHE_WINDOW), [readNow]);

  return { rewardsState: state, refreshOldRewards };
}

const getState = async (marketsByNetwork: MarketsByNetwork, maybeAccount?: string): Promise<RewardsState> => {
  const marketsWithPriceFeeds: MarketsWithPriceFeeds = Object.entries(marketsByNetwork).filter(
    ([, { chainInformation }]) => {
      return areRewardsSupported(chainInformation);
    }
  );

  if (maybeAccount === undefined) {
    const rewardsStateResponse = await fetch(getMarketRewardsStateEndpoint());
    const rewardsState = await rewardsStateResponse.json();

    const sanitizedRewardState: RewardsTokenState[] = rewardsState.map(convertApiResponse).map(sanitizeRewardState);
    const responses = getRewardStatesPerChain(sanitizedRewardState, marketsWithPriceFeeds);

    return [StateType.NoWallet, responses];
  } else {
    const rewardStateResponse = await fetch(getAccountRewardsStateEndpoint(maybeAccount));
    const rewardState = await rewardStateResponse.json();
    const sanitizedRewardState: AccountRewardsState[] = rewardState
      .map(convertApiResponse)
      .map(sanitizeRewardWithAccountState);

    const responses = getRewardStatesPerChain(sanitizedRewardState, marketsWithPriceFeeds);
    return [StateType.Hydrated, responses];
  }
};

/**
 * Convert responses from the API into a format that is easier to work with
 * on the rest of the frontend
 * 1. Convert the formatted string amounts to BigInts
 * 2. Convert the non-checksummed addresses to checksummed addresses
 * @param rewardState
 * @returns
 */
function sanitizeRewardState(rewardState: RewardsStateResponse) {
  // Floor to be safe. The API may return more decimal places than we need
  const minBorrow = BigInt(Math.floor(Number(rewardState.baseAsset.minBorrow) * 10 ** rewardState.baseAsset.decimals));
  const rewardAssetPrice = BigInt(Math.floor(Number(rewardState.rewardAsset.price) * 10 ** PRICE_PRECISION));

  return {
    baseAsset: {
      address: getAddress(rewardState.baseAsset.address),
      decimals: rewardState.baseAsset.decimals,
      minBorrow: minBorrow,
      name: rewardState.baseAsset.description,
      priceFeed: getAddress(rewardState.baseAsset.priceFeed),
      symbol: rewardState.baseAsset.symbol,
    },
    chainId: rewardState.chainId,
    comet: getAddress(rewardState.comet.address),
    cometRewards: getAddress(rewardState.cometRewards.address),
    rewardAsset: {
      address: getAddress(rewardState.rewardAsset.address),
      decimals: rewardState.rewardAsset.decimals,
      name: rewardState.rewardAsset.description,
      price: rewardAssetPrice,
      symbol: rewardState.rewardAsset.symbol,
    },
  };
}

function sanitizeRewardWithAccountState(rewardState: RewardsWithAccountStateResponse) {
  const amountOwed = BigInt(Math.floor(Number(rewardState.amountOwed) * 10 ** rewardState.rewardAsset.decimals));
  const borrowBalance = BigInt(Math.floor(Number(rewardState.borrowBalance) * 10 ** rewardState.baseAsset.decimals));
  const supplyBalance = BigInt(Math.floor(Number(rewardState.supplyBalance) * 10 ** rewardState.baseAsset.decimals));
  const walletBalance = BigInt(Math.floor(Number(rewardState.walletBalance) * 10 ** rewardState.rewardAsset.decimals));

  return {
    ...sanitizeRewardState(rewardState),
    amountOwed: amountOwed,
    borrowBalance: borrowBalance,
    supplyBalance: supplyBalance,
    walletBalance: walletBalance,
  };
}

/**
 * Converts the array of reward states into an array containing chainId and chain information as well
 * @param rewardStates: Reward states from the API. Could be either AccountRewardsState or RewardsTokenState
 * @param marketsWithPriceFeeds: Markets with price feeds
 * @returns
 */
function getRewardStatesPerChain<T extends { chainId: number }>(
  rewardStates: T[],
  marketsWithPriceFeeds: MarketsWithPriceFeeds
): [string, { chainInformation: ChainInformation; rewardsStates: T[] }][] {
  return marketsWithPriceFeeds.map(([chainId, { chainInformation }]) => {
    const rewardsStates = rewardStates.filter((rewardState) => {
      return rewardState.chainId === Number(chainId);
    });

    return [
      chainId,
      {
        chainInformation,
        rewardsStates,
      },
    ];
  });
}
