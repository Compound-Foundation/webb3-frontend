import { FACTOR_PRECISION, PRICE_PRECISION } from '@helpers/numbers';

// Display rules for institutional market supply rates.
//
// Institutional markets pay rewards denominated in the market's base asset (USDC
// terms) on top of the market's regular floating net supply rate. The program
// pays a fixed amount each day, shared among the whitelisted suppliers in
// proportion to their supply. The reward APR is therefore
//
//   (rewards per day * 365) / whitelisted supply
//
// and falls continuously as whitelisted supply grows, with no lower bound. No
// boosted rate is shown until whitelisted supply reaches the minimum below.
// Supply from addresses that are not whitelisted earns no rewards and does not
// change the rate.
//
// Rewards, whitelisted supply and the minimum are all amounts of the base asset,
// so the rate does not depend on the base asset's dollar price, and every page
// shows the same rate from the same balance.
//
// At 2,000 USDC a day: 500k USDC -> 146%, 1M -> 73%, 10M -> 7.3%, 20M -> 3.65%.
// To adjust the program, edit the constants below. Amounts are whole base tokens.
//
// Whitelisted supply is read from the chain (institutionalWhitelistedSupply.ts).
// When that read fails, getMarketRewardsAPRs passes the market's total supplied
// value in dollars here, which for a stablecoin is close to its token amount.
const REWARDS_PER_DAY = 2_000;
const MINIMUM_WHITELISTED_SUPPLY = 500_000;
const DAYS_PER_YEAR = 365;

// The date through which the boosted yield program applies, shown on the
// whitelisted card. Update when the program is extended.
export const INSTITUTIONAL_BOOST_END_DATE = new Date(2027, 2, 9); // March 9, 2027
// Display form of the end date, formatted once at module load
export const INSTITUTIONAL_BOOST_END_DATE_LABEL = INSTITUTIONAL_BOOST_END_DATE.toLocaleDateString('en-US', {
  month: 'long',
  day: 'numeric',
  year: 'numeric',
});

const TOKEN_SCALE = 10n ** BigInt(PRICE_PRECISION);

/**
 * The USDC-terms reward supply rate the program pays whitelisted suppliers.
 * @param whitelistedSupplied the base asset amount supplied by whitelisted addresses, in whole
 * tokens at PRICE_PRECISION; the market's total supplied value in dollars at PRICE_PRECISION when
 * whitelisted supply could not be read
 * @returns the reward supply rate, at FACTOR_PRECISION
 */
export function institutionalSupplyRewardRate(whitelistedSupplied: bigint): bigint {
  if (whitelistedSupplied < BigInt(MINIMUM_WHITELISTED_SUPPLY) * TOKEN_SCALE) {
    return 0n;
  }
  const rewardsPerYear = BigInt(REWARDS_PER_DAY * DAYS_PER_YEAR) * TOKEN_SCALE;
  return (rewardsPerYear * 10n ** BigInt(FACTOR_PRECISION)) / whitelistedSupplied;
}
