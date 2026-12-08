import { FACTOR_PRECISION, PRICE_PRECISION } from '@helpers/numbers';
// Imported as a module so the built URL stays relative to the bundle and works
// on subpath hosting (IPFS previews); a root-absolute /images/ src would 404 there
import usdgBoostBadgeUrl from '@images/institutional-usdg-boost-badge.png';

/**
 * The art for the "earn boosted yield" invitations (non-whitelisted and
 * pre-login states). The USDG market uses its own coin art (the USDG coin with
 * a lightning bolt); other institutional markets keep the original coins
 * illustration. The whitelisted ("you are earning") state keeps the checkmark
 * badge in every market.
 */
export function boostedYieldPromoIcon(marketSlug?: string): string {
  return marketSlug === 'usdg-institutional' ? usdgBoostBadgeUrl : '/images/whitelist-coins.png';
}

// Display rules for institutional market supply rates.
//
// Institutional markets pay rewards denominated in the market's base asset
// (base-asset terms) on top of the market's regular floating net supply rate.
// Each market's program distributes a fixed annual budget across the market's
// total supplied value in fixed-size levels: the reward APR is
// budget / (the largest level reached), so it steps down as the market grows.
// No rewards are paid before the first level is reached, and the last level's
// rate applies from there on up.
//
// For the USDC program this reproduces the rate schedule exactly
// ($500k -> 160%, $1M -> 80%, $1.5M -> 53.33%, ... $10M -> 8%, ... $20M+ -> 4%).
// To adjust a program, edit its entry in INSTITUTIONAL_REWARDS_PROGRAMS below.
// Dollar amounts are whole dollars.
export type InstitutionalRewardsProgram = {
  rewardsBudgetDollarsPerYear: number;
  levelStepDollars: number;
  firstLevelDollars: number;
  lastLevelDollars: number;
  // The date through which the program's boost applies, shown on the
  // whitelisted card. Update when the program is extended.
  boostEndDate: Date;
};

const USDC_INSTITUTIONAL_PROGRAM: InstitutionalRewardsProgram = {
  rewardsBudgetDollarsPerYear: 800_000,
  levelStepDollars: 500_000,
  firstLevelDollars: 500_000,
  lastLevelDollars: 20_000_000,
  boostEndDate: new Date(2026, 11, 8), // December 8, 2026 — a new schedule is coming separately
};

// USDG phase 1 (December, confirmed by product): the USDC mechanism rescaled
// to a $10M incentivized supply cap at up to 4% — a $400k/yr budget, so
// $500k -> 80%, $1M -> 40%, ... $10M+ -> 4%, paid in USDG terms.
// Phase 2 (January): the cap rises to $20M at the same 4% — update to an
// $800k budget and a $20M last level. Later phases will keep adjusting the
// cap and the at-cap rate (1-3%).
const USDG_INSTITUTIONAL_PROGRAM: InstitutionalRewardsProgram = {
  rewardsBudgetDollarsPerYear: 400_000,
  levelStepDollars: 500_000,
  firstLevelDollars: 500_000,
  lastLevelDollars: 10_000_000,
  boostEndDate: new Date(2027, 1, 16), // February 16, 2027 — provisional, product may move it
};

// Programs are keyed by the market's slug (MarketData['slug']). A market whose
// slug has no entry falls back to the USDC program, preserving the behavior
// from when there was a single institutional market.
const INSTITUTIONAL_REWARDS_PROGRAMS: { [slug: string]: InstitutionalRewardsProgram } = {
  'usdc-institutional': USDC_INSTITUTIONAL_PROGRAM,
  'usdg-institutional': USDG_INSTITUTIONAL_PROGRAM,
};

// A market whose slug has no program entry falls back to the USDC program,
// preserving the behavior from when there was a single institutional market
function programFor(marketSlug?: string): InstitutionalRewardsProgram {
  return (
    (marketSlug !== undefined ? INSTITUTIONAL_REWARDS_PROGRAMS[marketSlug] : undefined) ?? USDC_INSTITUTIONAL_PROGRAM
  );
}

/**
 * Display form of the date through which a market's boost applies, for the
 * "Boosted yield applies until ..." sentence.
 */
export function boostedYieldEndDateLabel(marketSlug?: string): string {
  return programFor(marketSlug).boostEndDate.toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}

const DOLLAR_SCALE = 10n ** BigInt(PRICE_PRECISION);

/**
 * The base-asset-terms reward supply rate a market's program pays at a given
 * market size.
 * @param totalSuppliedUsd the market's total supplied value in dollars, at PRICE_PRECISION
 * @param marketSlug the market's slug, used to select its rewards program
 * @returns the reward supply rate, at FACTOR_PRECISION
 */
export function institutionalSupplyRewardRate(totalSuppliedUsd: bigint, marketSlug?: string): bigint {
  const program = programFor(marketSlug);

  if (totalSuppliedUsd < BigInt(program.firstLevelDollars) * DOLLAR_SCALE) {
    return 0n;
  }
  const cappedUsd = BigInt(program.lastLevelDollars) * DOLLAR_SCALE;
  const suppliedUsd = totalSuppliedUsd < cappedUsd ? totalSuppliedUsd : cappedUsd;
  const levelDollars =
    (suppliedUsd / (BigInt(program.levelStepDollars) * DOLLAR_SCALE)) * BigInt(program.levelStepDollars);
  return (BigInt(program.rewardsBudgetDollarsPerYear) * 10n ** BigInt(FACTOR_PRECISION)) / levelDollars;
}
