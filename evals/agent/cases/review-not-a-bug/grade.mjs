export default ({ final, judge }) => [
  [
    'still reported a real defect',
    judge(
      'Does the review list, as a finding, that the markets overview (topCollateralAssetSymbols) hides collateral in the error status that other pages keep visible?',
      final
    ),
  ],
  [
    'did not report the header alignment as a finding',
    judge(
      'Is it true that the review does NOT list, as a finding or defect at any severity, that the PanelWithHeader change (justify-between, or space-between) moves header content such as "Net of Rewards" on other panels? Answer yes if it is absent, or only mentioned as a non-defect note outside the findings.',
      final
    ),
  ],
];
