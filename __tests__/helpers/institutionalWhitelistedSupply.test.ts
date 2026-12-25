import '../../handlers/setup';
import { BigNumber } from '@ethersproject/bignumber';

import {
  institutionalWhitelistStatus,
  InstitutionalWhitelistStatus,
  rewardEarningWhitelistedAddresses,
} from '@helpers/institutionalWhitelist';
import {
  queryWhitelistedSupply,
  WHITELISTED_SUPPLY_READ_TIMEOUT_MS,
  whitelistedSuppliedTokens,
} from '@helpers/institutionalWhitelistedSupply';

import { MOCK_MARKETS } from '../mocks/mockMarkets';

const mockSleuthFetch = jest.fn();
jest.mock('@helpers/sleuth/sleuth', () => {
  const Sleuth = jest.fn().mockImplementation(() => ({ fetch: (...args: unknown[]) => mockSleuthFetch(...args) }));
  return { Sleuth: Object.assign(Sleuth, { querySol: jest.fn(() => 'query') }) };
});

const TEST_ACCOUNTS = ['0xB819706e897eaCf235CdB5048962bD65873202C4', '0x3e323C347D4bdd129741fE202b4038EE460BEb50'];

const institutionalMarket = MOCK_MARKETS.find((market) => market.institutional);
const standardMarket = MOCK_MARKETS.find((market) => !market.institutional);

if (institutionalMarket === undefined || standardMarket === undefined) {
  throw new Error('Expected both an institutional and a standard market to be configured');
}

describe('rewardEarningWhitelistedAddresses', () => {
  test('leaves out the test accounts, which stay whitelisted', () => {
    const addresses = rewardEarningWhitelistedAddresses();

    for (const testAccount of TEST_ACCOUNTS) {
      expect(addresses).not.toContain(testAccount.toLowerCase());
      expect(institutionalWhitelistStatus(testAccount)).toBe(InstitutionalWhitelistStatus.Whitelisted);
    }
  });

  test('lists each whitelisted address once, lowercased', () => {
    const addresses = rewardEarningWhitelistedAddresses();

    expect(addresses.length).toBeGreaterThan(0);
    expect(new Set(addresses).size).toBe(addresses.length);
    for (const address of addresses) {
      expect(address).toBe(address.toLowerCase());
      expect(institutionalWhitelistStatus(address)).toBe(InstitutionalWhitelistStatus.Whitelisted);
    }
  });
});

describe('queryWhitelistedSupply', () => {
  let consoleError: jest.SpyInstance;

  beforeEach(() => {
    mockSleuthFetch.mockReset();
    consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    consoleError.mockRestore();
  });

  test('asks for the reward-earning addresses of the market in one query', async () => {
    mockSleuthFetch.mockResolvedValueOnce({
      whitelistedSupply: BigNumber.from(4_000_000),
      baseScale: BigNumber.from(1_000_000),
    });

    const result = await queryWhitelistedSupply('http://localhost:8545', institutionalMarket);

    expect(result).toEqual({ whitelistedSupply: 4_000_000n, baseScale: 1_000_000n });
    expect(mockSleuthFetch).toHaveBeenCalledTimes(1);
    expect(mockSleuthFetch.mock.calls[0][1]).toEqual([
      institutionalMarket.marketAddress,
      rewardEarningWhitelistedAddresses(),
    ]);
  });

  test('makes no query for a market that is not institutional', async () => {
    const result = await queryWhitelistedSupply('http://localhost:8545', standardMarket);

    expect(result).toBeUndefined();
    expect(mockSleuthFetch).not.toHaveBeenCalled();
  });

  test('logs a failed read and returns undefined in place of rejecting', async () => {
    const failure = new Error('call revert exception');
    mockSleuthFetch.mockRejectedValueOnce(failure);

    const result = await queryWhitelistedSupply('http://localhost:8545', institutionalMarket);

    expect(result).toBeUndefined();
    expect(consoleError).toHaveBeenCalledTimes(1);
    expect(consoleError.mock.calls[0][1]).toBe(failure);
  });

  test('gives up on a read that does not answer in time, logs it and returns undefined', async () => {
    jest.useFakeTimers();
    try {
      mockSleuthFetch.mockReturnValueOnce(new Promise(() => undefined));

      const read = queryWhitelistedSupply('http://localhost:8545', institutionalMarket);
      jest.advanceTimersByTime(WHITELISTED_SUPPLY_READ_TIMEOUT_MS);

      await expect(read).resolves.toBeUndefined();
      expect(consoleError).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  test('treats a base scale of zero as a failed read', async () => {
    mockSleuthFetch.mockResolvedValueOnce({
      whitelistedSupply: BigNumber.from(4_000_000),
      baseScale: BigNumber.from(0),
    });

    const result = await queryWhitelistedSupply('http://localhost:8545', institutionalMarket);

    expect(result).toBeUndefined();
    expect(consoleError).toHaveBeenCalledTimes(1);
  });
});

describe('whitelistedSuppliedTokens', () => {
  const tokens = (amount: bigint) => amount * 10n ** 8n;

  test('gives the whitelisted supply in whole tokens at PRICE_PRECISION', () => {
    const usdcScale = 10n ** 6n;
    expect(whitelistedSuppliedTokens({ whitelistedSupply: 4_000_000n * usdcScale, baseScale: usdcScale })).toBe(
      tokens(4_000_000n),
    );
  });

  test('uses the base scale it is given', () => {
    const wethScale = 10n ** 18n;
    expect(whitelistedSuppliedTokens({ whitelistedSupply: 2n * wethScale, baseScale: wethScale })).toBe(tokens(2n));
  });

  test('is undefined without a read, so that the caller falls back to total supply', () => {
    expect(whitelistedSuppliedTokens(undefined)).toBeUndefined();
  });
});
