/** The Sleuth contract to send a chain's queries to. */
export function getSleuthOptions(chainId: number): { contractAddress: string } {
  //TODO: This should be moved into the Sleuth code...
  const SLEUTH_CONTRACT_ADDRESS = '0xc6a613fdac3465d250df7ff3cc21bec86eb8a372';
  const MANTLE_CHAIN_ID = 5000;
  const MANTLE_SLEUTH_CONTRACT_ADDRESS = '0x1C31c10691Ba7728A04C2bAa2ac02E663a87466F'; // https://mantlescan.xyz/address/0x1C31c10691Ba7728A04C2bAa2ac02E663a87466F

  // for Mantle our Sleuth contract is deployed on a different address than usual
  return chainId === MANTLE_CHAIN_ID
    ? { contractAddress: MANTLE_SLEUTH_CONTRACT_ADDRESS }
    : { contractAddress: SLEUTH_CONTRACT_ADDRESS };
}
