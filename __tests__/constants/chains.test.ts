import { constants } from 'ethers';

import type { CHAINS as Chains } from '@constants/chains';

/** Loads `chains.ts` afresh, and reports whether that loaded the `ethers` package. */
function loadChains() {
  let isEthersLoaded = false;
  let chains: typeof Chains | undefined;
  jest.isolateModules(() => {
    jest.doMock('ethers', () => {
      isEthersLoaded = true;
      return jest.requireActual('ethers');
    });
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    chains = require('@constants/chains').CHAINS;
  });
  jest.dontMock('ethers');
  return { chains: chains as typeof Chains, isEthersLoaded };
}

describe('CHAINS', () => {
  test('loads without the ethers package, which every importer would pay for', () => {
    expect(loadChains().isEthersLoaded).toBe(false);
  });

  test('gives every asset override that changes the address the zero address, which marks a native token', () => {
    const changedAddresses = Object.values(loadChains().chains).flatMap((chain) =>
      Object.entries(chain.assetOverrides ?? {})
        .filter(([tokenAddress, token]) => token.address !== tokenAddress)
        .map(([, token]) => token.address)
    );
    expect(changedAddresses).toEqual(Array(10).fill(constants.AddressZero));
  });
});
