// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.16;

interface CometSupply {
  function balanceOf(address account) external view returns (uint256);

  function baseScale() external view returns (uint256);
}

// Sums the base supply balances of a list of accounts in one call. Kept apart from CometQuery so
// that the bytecode sent with each call stays small.
contract WhitelistedSupplyQuery {
  /**
   * @param comet the market to read
   * @param accounts the accounts to sum; the caller removes duplicates
   * @return whitelistedSupply the accounts' combined base supply balance, in base units
   * @return baseScale the number of base units in one whole base token
   */
  function query(
    CometSupply comet,
    address[] calldata accounts
  ) external view returns (uint256 whitelistedSupply, uint256 baseScale) {
    for (uint256 i = 0; i < accounts.length; i++) {
      whitelistedSupply += comet.balanceOf(accounts[i]);
    }
    baseScale = comet.baseScale();
  }
}
