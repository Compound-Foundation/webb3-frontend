import { StaticJsonRpcProvider } from '@ethersproject/providers';
import { BigNumber } from 'ethers';
import { ConnectionInfo } from 'ethers/lib/utils';

import { rewardEarningWhitelistedAddresses } from '@helpers/institutionalWhitelist';
import WhitelistedSupplyQuery from '@helpers/sleuth/out/WhitelistedSupplyQuery.sol/WhitelistedSupplyQuery.json';
import { Sleuth } from '@helpers/sleuth/sleuth';
import { getSleuthOptions } from '@helpers/sleuth/sleuthOptions';
import { MarketData, MarketDataLoaded } from '@types';

/** A market's whitelisted and total base supply, in base units, read at the same block. */
export type WhitelistedSupply = {
  whitelistedSupply: bigint;
  totalSupply: bigint;
};

type WhitelistedSupplyQueryArgs = [
  string, // comet address
  string[], // accounts to sum
];

type WhitelistedSupplyResponse = {
  whitelistedSupply: BigNumber;
  totalSupply: BigNumber;
};

const QUERY = Sleuth.querySol<WhitelistedSupplyResponse, WhitelistedSupplyQueryArgs>(WhitelistedSupplyQuery);

/**
 * Reads how much of an institutional market's supply belongs to the whitelisted
 * addresses that earn the boosted rate, in one RPC call.
 *
 * The read never rejects. A failure is logged and returns undefined, and the
 * caller then computes the boosted rate from the market's total supply.
 * @returns undefined for a market that is not institutional, or when the read fails
 */
export async function queryWhitelistedSupply(
  providerConnection: string | ConnectionInfo,
  market: MarketData | MarketDataLoaded,
): Promise<WhitelistedSupply | undefined> {
  if (!market.institutional) {
    return undefined;
  }

  try {
    const provider = new StaticJsonRpcProvider(providerConnection);
    const sleuth = new Sleuth(provider, getSleuthOptions(market.chainInformation.chainId));
    const response = await sleuth.fetch<WhitelistedSupplyResponse, WhitelistedSupplyQueryArgs>(QUERY, [
      market.marketAddress,
      rewardEarningWhitelistedAddresses(),
    ]);
    return {
      whitelistedSupply: response.whitelistedSupply.toBigInt(),
      totalSupply: response.totalSupply.toBigInt(),
    };
  } catch (error) {
    console.error(
      `Failed to read the whitelisted supply of ${market.marketAddress}; the boosted rate falls back to total supply`,
      error,
    );
    return undefined;
  }
}

/**
 * The dollar value of a market's whitelisted supply: the whitelisted share of
 * the market's total supplied value.
 * @param totalSuppliedUsd the market's total supplied value in dollars, at PRICE_PRECISION
 * @param whitelistedSupply the result of queryWhitelistedSupply
 * @returns the whitelisted supplied value at PRICE_PRECISION, or undefined when there is no read to use
 */
export function whitelistedSuppliedUsd(
  totalSuppliedUsd: bigint,
  whitelistedSupply: WhitelistedSupply | undefined,
): bigint | undefined {
  if (whitelistedSupply === undefined) {
    return undefined;
  }
  if (whitelistedSupply.totalSupply === 0n) {
    return 0n;
  }
  return (totalSuppliedUsd * whitelistedSupply.whitelistedSupply) / whitelistedSupply.totalSupply;
}
