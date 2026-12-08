import { institutionalSupplyRewardRate } from '@helpers/institutionalRates';
import { getRewardsAPR } from '@helpers/numbers';
import {
  AccountRewardsState, MarketData,
  MarketDataLoaded,
  RewardsState,
  StateType
} from '@types';

export function getRewardsForMarket(
  rewards: RewardsState,
  accountRewardsState: AccountRewardsState
): undefined | AccountRewardsState {
  if (rewards[0] === StateType.Hydrated && rewards[1] !== undefined) {
    for (let i = 0; i < rewards[1].length; i++) {
      const [, rewardsAccountStates] = rewards[1][i];

      for (let j = 0; j < rewardsAccountStates.rewardsStates.length; j++) {
        const rewardState = rewardsAccountStates.rewardsStates[j];
        if (rewardState.comet === accountRewardsState.comet && rewardState.chainId === accountRewardsState.chainId) {
          return rewardState;
        }
      }
    }
  }
  return undefined;
}

export type MarketRewardsAPRs = {
  borrowRewardsAPR: bigint;
  supplyRewardsAPR: bigint;
  rewardsAssetSymbol?: string;
  isInstitutional?: boolean;
};

export const getMarketRewardsAPRs = (
  market: MarketData | MarketDataLoaded,
  rewards: RewardsState,
  totalBaseSupplyInDollars: bigint,
  totalBaseBorrowInDollars: bigint,
  // The base asset amount supplied by whitelisted addresses, in whole tokens at PRICE_PRECISION.
  // Only an institutional market uses it. Undefined for any other market, and when it could not
  // be read.
  whitelistedBaseSupply?: bigint
): MarketRewardsAPRs => {
  if (market?.rewardsOverwrite) {
    const rewardState = rewards[1]
      ?.find(([id]) => +id === +market.chainInformation.chainId)?.[1]
      ?.rewardsStates.find(
        (state) => state.comet.toLowerCase() === market.marketAddress.toLowerCase()
      );

    const rewardsAssetPrice = rewardState?.rewardAsset.price ?? 0n;

    return {
      borrowRewardsAPR:
        market.rewardsOverwrite.borrowRewardsAPR ??
        getRewardsAPR(market.rewardsOverwrite.borrowCompPerDay, rewardsAssetPrice, totalBaseBorrowInDollars),
      supplyRewardsAPR:
        market.rewardsOverwrite.supplyRewardsAPR ??
        getRewardsAPR(market.rewardsOverwrite.supplyCompPerDay, rewardsAssetPrice, totalBaseSupplyInDollars),
      rewardsAssetSymbol: market.rewardsOverwrite.rewardsAssetSymbol,
    };
  }

  if (market?.institutional) {
    return {
      borrowRewardsAPR: 0n,
      // Without a whitelisted supply figure the rate uses total supply, in dollars, so that some
      // boost still shows. Total supply is at least as large, so this rate is lower or equal, except while
      // whitelisted supply is under the minimum: there the true rate is zero and this one may not be
      supplyRewardsAPR: institutionalSupplyRewardRate(whitelistedBaseSupply ?? totalBaseSupplyInDollars),
      isInstitutional: true,
    };
  }

  return {
    borrowRewardsAPR: 0n,
    supplyRewardsAPR: 0n,
  };
};
