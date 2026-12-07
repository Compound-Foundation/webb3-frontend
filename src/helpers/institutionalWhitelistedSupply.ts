import { StaticJsonRpcProvider } from '@ethersproject/providers';
import { BigNumber } from 'ethers';
import { ConnectionInfo } from 'ethers/lib/utils';

import { rewardEarningWhitelistedAddresses } from '@helpers/institutionalWhitelist';
import WhitelistedSupplyQuery from '@helpers/sleuth/out/WhitelistedSupplyQuery.sol/WhitelistedSupplyQuery.json';
import { Sleuth } from '@helpers/sleuth/sleuth';
import { getSleuthOptions } from '@helpers/sleuth/sleuthOptions';
import { MarketData, MarketDataLoaded } from '@types';

/** What the whitelisted addresses of a market have supplied. */
export type WhitelistedSupply = {
  /** Their combined base supply balance, in base units. */
  whitelistedSupply: bigint;
  /** The number of base units in one whole base token. */
  baseScale: bigint;
};

type WhitelistedSupplyResponse = {
  whitelistedSupply: BigNumber;
  baseScale: BigNumber;
};

type WhitelistedSupplyQueryArgs = [
  string, // comet address
  string[], // accounts to sum
];

const QUERY = Sleuth.querySol<WhitelistedSupplyResponse, WhitelistedSupplyQueryArgs>(WhitelistedSupplyQuery);

// How long a read may take before the app gives up on it. Each caller waits for the read before it
// publishes its market data, so a slow read must not hold that data back for the two minutes ethers
// allows a request.
export const WHITELISTED_SUPPLY_READ_TIMEOUT_MS = 5_000;

function rejectAfter(milliseconds: number): { deadline: Promise<never>; cancel: () => void } {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error(`No response within ${milliseconds} ms`)), milliseconds);
  });
  return { deadline, cancel: () => clearTimeout(timeoutId) };
}

/**
 * Reads how much of an institutional market's supply belongs to the whitelisted
 * addresses that earn the boosted rate, in one RPC call.
 *
 * The read never rejects and settles within WHITELISTED_SUPPLY_READ_TIMEOUT_MS.
 * A failure or a late answer is logged and returns undefined, and the caller
 * then computes the boosted rate from the market's total supply. The test
 * accounts on the whitelist are not counted.
 * @returns undefined for a market that is not institutional, or when the read
 * fails or does not answer in time
 */
export async function queryWhitelistedSupply(
  providerConnection: string | ConnectionInfo,
  market: MarketData | MarketDataLoaded,
): Promise<WhitelistedSupply | undefined> {
  if (!market.institutional) {
    return undefined;
  }

  const { deadline, cancel } = rejectAfter(WHITELISTED_SUPPLY_READ_TIMEOUT_MS);
  try {
    const provider = new StaticJsonRpcProvider(providerConnection);
    const sleuth = new Sleuth(provider, getSleuthOptions(market.chainInformation.chainId));
    const response = await Promise.race([
      sleuth.fetch<WhitelistedSupplyResponse, WhitelistedSupplyQueryArgs>(QUERY, [
        market.marketAddress,
        rewardEarningWhitelistedAddresses(),
      ]),
      deadline,
    ]);
    return {
      whitelistedSupply: response.whitelistedSupply.toBigInt(),
      baseScale: response.baseScale.toBigInt(),
    };
  } catch (error) {
    console.error(
      `Failed to read the whitelisted supply of ${market.marketAddress}; the boosted rate falls back to total supply`,
      error,
    );
    return undefined;
  } finally {
    cancel();
  }
}

/**
 * The dollar value of a market's whitelisted supply, priced on its own. It
 * does not depend on the caller's total supply figure, which on the markets
 * list comes from the API and can be older than the read.
 * @param whitelistedSupply the result of queryWhitelistedSupply
 * @param baseAssetPriceUsd the base asset's dollar price, at PRICE_PRECISION
 * @returns the whitelisted supplied value at PRICE_PRECISION, or undefined when there is no read to use
 */
export function whitelistedSuppliedUsd(
  whitelistedSupply: WhitelistedSupply | undefined,
  baseAssetPriceUsd: bigint,
): bigint | undefined {
  if (whitelistedSupply === undefined) {
    return undefined;
  }
  return (whitelistedSupply.whitelistedSupply * baseAssetPriceUsd) / whitelistedSupply.baseScale;
}
