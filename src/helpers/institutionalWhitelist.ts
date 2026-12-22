// Manually maintained allowlist of addresses eligible for the institutional
// market's boosted supply rate. To whitelist an address, add it to the array
// below (checksummed or not — comparison is case-insensitive). The combined
// supply of these addresses, test accounts aside, sets the boosted rate.
const WHITELISTED_ADDRESSES: string[] = [
  '0xB819706e897eaCf235CdB5048962bD65873202C4', // test account
  '0x3e323C347D4bdd129741fE202b4038EE460BEb50', // test account
  '0x38F6a1B46144fAEe6a6D9F79D8dE264C18e23848',
  '0x0efccbb9e2c09ea29551879bd9da32362b32fc89',
  '0x616de58c011f8736fa20c7ae5352f7f6fb9f0669',
  '0x4352Cc849b33a936Ad93bB109aFDec1c89653b4f',
  '0x8BacCcA3e83843555867b3865d7689D099406567',
  '0xdCD8Cb1E2Ba62fAEF6c4C258508D7D959E5F3408',
  '0x1676D23711186076Fa74aa53511dDa750A1F0D9A',
  '0x5f2b6e70aa6a217e9ecd1ed7d0f8f38ce9a348a2',
  '0xB81a0e6c38c3Fec8A171cFE9631F60127a0C5bfD',
  '0xBd03f945BB0A6f12b005c6BDB6F6A4928e7E28C0',
  '0x570DB3c28c16242f3ca7533530ad5C51a89632e9',
  '0x7cCE98E315e406a8946ACce9768093D37a90372B',
  '0x55bAe6690d46EA94D7F05DF7c80A85E322421fB6',
  '0xE4D7aBa4e22FF761F5848e286F5DCdA556520e02',
  '0x133289557d457f9EdDD07989ab0920005c686181',
  '0xe0D11BEE20b55E6EAB86DE694F9D8bb2022457C4',
  '0xa9C9ab34F60363dD0C57cA005b14E19E4CE962ed',
  '0x48AACE1f5547f201178FD422f93117DaA03a38c1',
  '0xb70e6D175bA40ea96CaEa43aae066d436CB24043',
  '0xDff74a333383F4557Eb269625d96Cf8682e92813',
  '0x666FcB28F39053cF758a17a19B239388eF764577',
  '0xc0045D10A99655f7CA9c757901ea78Ef16fC9B8a',
  '0xd4C5B2c009fFb92104BF3b493B9cE916329a67e9',
  '0xcA411F8a30fDaC0850d2a2DA86c4ac1783630932',
  '0x2FC19a4d71defBA7bEE5f9691FA3c461d67D6224',
  '0x4fc126B084fD491cF417c306717019e9C0d6d087',
  '0xe8CC7A32F972dB11d2D500e52F8819CB0bE4A299',
  '0x4F2083f5fBede34C2714aFfb3105539775f7FE64',
  '0xeb79aF8570f8a523D17A47706cF28dA41B490ea0',
  '0x50c1a709F810053F40763FBa99F5F11b9b486289',
  '0x75CA06D9d3784335c74a9bb4dEB1C1C771149637',
];

// Whitelisted addresses that exist for testing only. They see the whitelisted
// experience, but their balances are left out of the whitelisted supply that
// the boosted rate is computed from. Each must also be in WHITELISTED_ADDRESSES.
const TEST_ADDRESSES: string[] = [
  '0xB819706e897eaCf235CdB5048962bD65873202C4',
  '0x3e323C347D4bdd129741fE202b4038EE460BEb50',
];

/**
 * The whitelisted addresses whose supply earns the boosted rate: the whitelist
 * without the test accounts, lowercased, each address once.
 */
export function rewardEarningWhitelistedAddresses(): string[] {
  const testAddresses = new Set(TEST_ADDRESSES.map((address) => address.toLowerCase()));
  const addresses = WHITELISTED_ADDRESSES.map((address) => address.toLowerCase()).filter(
    (address) => !testAddresses.has(address),
  );
  return [...new Set(addresses)];
}

export enum InstitutionalWhitelistStatus {
  NoWallet = 'no-wallet',
  NotWhitelisted = 'not-whitelisted',
  Whitelisted = 'whitelisted',
}

export function institutionalWhitelistStatus(account: string | undefined): InstitutionalWhitelistStatus {
  if (account === undefined || account === '') {
    return InstitutionalWhitelistStatus.NoWallet;
  }
  return WHITELISTED_ADDRESSES.some((address) => address.toLowerCase() === account.toLowerCase())
    ? InstitutionalWhitelistStatus.Whitelisted
    : InstitutionalWhitelistStatus.NotWhitelisted;
}
