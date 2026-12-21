import { defaultAbiCoder } from '@ethersproject/abi';
import { Contract } from '@ethersproject/contracts';
import { JsonRpcProvider } from '@ethersproject/providers';
import { renderHook } from '@testing-library/react';

import { getBulkerTrxData } from '@helpers/bulkerActions';
import { useWriteCometState } from '@hooks/useWriteCometState';
import { AccountRewardsState, ActionType, MarketDataLoaded } from '@types';

import { mockBaseAsset } from '../mocks/mockBaseAsset';
import { MOCK_DEFAULT_MARKET } from '../mocks/mockMarkets';
import { mockWeb3 } from '../mocks/mockWeb3';

jest.mock('@ethersproject/contracts', () => ({
  ...jest.requireActual('@ethersproject/contracts'),
  Contract: jest.fn((address) => ({ address, claim: jest.fn(), estimateGas: { claim: jest.fn() } })),
}));

const account = '0x0000000000000000000000000000000000000001';
const provider = new JsonRpcProvider('http://127.0.0.1:8545', 1);
const baseAsset = mockBaseAsset();
// A claim can belong to a different market on the same network.
const claim: AccountRewardsState = {
  chainId: 1,
  comet: '0x0000000000000000000000000000000000000002',
  cometRewards: '0x0000000000000000000000000000000000000003',
  baseAsset,
  rewardAsset: {
    address: '0x0000000000000000000000000000000000000004',
    name: 'Compound',
    symbol: 'COMP',
    decimals: 18,
    price: 1n,
  },
  amountOwed: 1n,
  walletBalance: 0n,
  supplyBalance: 0n,
  borrowBalance: 0n,
};

test('a direct claim uses the rewards response for both contracts', async () => {
  const addTransaction = jest.fn();
  const web3 = { ...mockWeb3, write: { ...mockWeb3.write, provider, account } };
  const { result } = renderHook(() => useWriteCometState(web3, addTransaction));
  await result.current.claimReward(claim, claim.rewardAsset.address, 'Claim Rewards', 0);
  expect(Contract).toHaveBeenCalledWith(claim.cometRewards, expect.anything(), expect.anything());
  expect(addTransaction.mock.calls[0][5]).toEqual([claim.comet, account, true]);
});

test('the pinned Bulker encodes both claim addresses from the rewards response', () => {
  const market = MOCK_DEFAULT_MARKET as unknown as MarketDataLoaded;
  const { bulker, bulkerCallData } = getBulkerTrxData(
    account,
    provider,
    market,
    baseAsset,
    [],
    [[ActionType.ClaimRewards, claim.rewardAsset, claim.amountOwed, claim]],
  );
  expect(bulker.address).toBe(market.bulkerAddress);
  expect(defaultAbiCoder.decode(['address', 'address', 'address', 'bool'], bulkerCallData[0])).toEqual([
    claim.comet,
    claim.cometRewards,
    account,
    true,
  ]);
});
