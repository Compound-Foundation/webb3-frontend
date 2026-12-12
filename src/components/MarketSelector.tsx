import { useState, useRef, useContext, Fragment } from 'react';

import Tooltip from '@components/Tooltip';
import { getSelectedMarketContext } from '@contexts/SelectedMarketContext';
import { iconNameForChainId } from '@helpers/assets';
import { areSameMarket, getMarket, getMarketsByNetwork, isV2Market, V2_MARKET_KEY } from '@helpers/markets';
import { V2_URL } from '@helpers/urls';
import { useMarkets } from '@hooks/useMarkets';
import useOnClickOutside from '@hooks/useOnClickOutside';
import { MarketData, MarketDataLoaded, MarketsByNetwork, StateType } from '@types';

import IconPair from './IconPair';
import { ArrowRightNoDash, CaretDown, CheckMark, CircleExclamation, TailSpin } from './Icons';
import MarketNetworkIcon from './MarketNetworkIcon';

const APPROVE_IN_WALLET = 'Approve in wallet';
const LEGACY = 'Legacy';
const INSTITUTIONAL = 'Institutional';
const MARKETS_SECTION = 'Markets';
const NEW = 'New';
const MARKETS_UNAVAILABLE = 'Markets unavailable';
const MARKET_UNAVAILABLE = 'Market temporarily unavailable.';

const MarketSelector = () => {
  const [marketDropdownActive, setMarketDropdownActive] = useState<boolean>(false);
  const { selectedMarket, selectMarket, readOnlyMarket } = useContext(getSelectedMarketContext());
  const currentMarket = readOnlyMarket ?? selectedMarket[1];
  const [selectedChainId, setSelectedChainId] = useState<number>(currentMarket?.chainInformation.chainId ?? 1);
  const [marketsStateType, marketsState] = useMarkets();
  const marketsByNetwork = getMarketsByNetwork(marketsStateType === StateType.Hydrated ? marketsState.markets : []);
  // A market list refresh can drop the network picked earlier
  const shownChainId = selectedChainId in marketsByNetwork ? selectedChainId : Number(Object.keys(marketsByNetwork)[0]);

  const ref = useRef(null);

  useOnClickOutside(ref, () => setMarketDropdownActive(false));

  if (marketsStateType === StateType.Loading && marketsState.loadFailed) {
    return (
      <div className="header__pill-dropdown market-selector market-selector--unavailable">
        <label className="label label--secondary market-selector__unavailable-label market-selector__unavailable-label-container">
          {MARKETS_UNAVAILABLE}
        </label>
      </div>
    );
  }

  if (currentMarket === undefined) {
    return null;
  }

  return (
    <div ref={ref} className="header__pill-dropdown market-selector L2">
      <div className="dropdown">
        <SelectedMarket
          active={marketDropdownActive}
          market={currentMarket}
          onClick={() => {
            setMarketDropdownActive(!marketDropdownActive);
          }}
        />

        {marketDropdownActive && (
          <div className={`dropdown__content`}>
            <SupportedNetworks
              marketsByNetwork={marketsByNetwork}
              selectedChainId={shownChainId}
              setSelectedChainId={setSelectedChainId}
            />
            <SupportedMarkets
              currentMarket={currentMarket}
              markets={marketsByNetwork[shownChainId]?.markets ?? []}
              pathname={location.pathname}
              onSelectMarket={(market: MarketData) => {
                setMarketDropdownActive(false);
                selectMarket(market);
              }}
            />
          </div>
        )}
      </div>
    </div>
  );
};

type SelectedMarketProps = {
  active: boolean;
  market: MarketData | MarketDataLoaded;
  onClick: () => void;
};

const SelectedMarket = ({ active, market, onClick }: SelectedMarketProps) => {
  const [marketsStateType, marketsState] = useMarkets();
  // The market list symbol stays the same once the market loads, unlike the on-chain one,
  // so the label doesn't change
  const configMarket =
    marketsStateType === StateType.Hydrated
      ? getMarket(marketsState.markets, market.chainInformation.chainId, market.marketAddress)
      : undefined;
  const currentChainName = market.chainInformation.name;
  const currentBaseToken = configMarket?.baseAsset.symbol ?? market.baseAsset.symbol;

  return (
    <div
      className={`button market-selector__selected-market${active ? ' market-selector__selected-market--active' : ''}`}
      onClick={onClick}
    >
      {market.iconPair ? (
        <IconPair className="mobile-hide" icon1={market.iconPair[1]} icon2={market.iconPair[0]} />
      ) : null}

      <div className="market-selector__selected-market__info">
        <label className="label text-color--1 L1">{currentBaseToken}</label>
      </div>
      <div className="market-selector__selected-market__info">
        <label className="label text-color--2 L1">{currentChainName}</label>
      </div>
      <div className="market-selector__selected-market__info">
        <label className="label label--secondary text-color--2">
          <CaretDown className="market-selector__selected-market__info--caret-down" />
        </label>
      </div>
    </div>
  );
};

type SupportedNetworksProps = {
  marketsByNetwork: MarketsByNetwork;
  selectedChainId: number;
  setSelectedChainId: (chainId: number) => void;
};

const SupportedNetworks = ({ marketsByNetwork, selectedChainId, setSelectedChainId }: SupportedNetworksProps) => {
  const networks = Object.entries(marketsByNetwork)
    .sort((a, b) => {
      if (a[1].markets.length < b[1].markets.length) {
        return -1;
      }
      if (a[1].markets.length > b[1].markets.length) {
        return 1;
      }

      return b[1].chainInformation.name.localeCompare(a[1].chainInformation.name);
    })
    .reverse();

  if (networks.length <= 1) {
    return null;
  }

  return (
    <>
      <div className="market-selector__options">
        {networks.map(([_chainId, { chainInformation, markets }]) => {
          const chainId = Number(_chainId);
          return (
            <div
              className={`market-selector__option${
                chainId === selectedChainId ? ' market-selector__option--active' : ''
              }`}
              onMouseEnter={() => {
                setSelectedChainId(chainId);
              }}
              key={chainId}
            >
              <MarketNetworkIcon icon={iconNameForChainId(chainId)} />
              <div className="market-selector__option__info">
                <span className="label text-color--1 L1">{chainInformation.name}</span>
              </div>

              <div className="market-selector__option__info--right">
                <span className="label text-color--2 L1">{markets.filter((market) => !isV2Market(market)).length}</span>
              </div>
              <div className="market-selector__option__info market-selector__option--arrow">
                <ArrowRightNoDash className="svg--icon--3 extension-list-row__arrow-select" />
              </div>
            </div>
          );
        })}
      </div>
      <div className="divider"></div>
    </>
  );
};

type MarketOptionProps = {
  isCurrentMarket: boolean;
  isError: boolean;
  market: MarketData;
  pathname: string;
  onClick: () => void;
  loading: boolean;
};

const MarketOption = ({ isCurrentMarket, isError, market, pathname, onClick, loading }: MarketOptionProps) => {
  const [hovered, setHovered] = useState(false);
  const hoverHandlers = { onMouseEnter: () => setHovered(true), onMouseLeave: () => setHovered(false) };
  const content = (
    <>
      <MarketNetworkIcon icon={market.iconPair[1]} className={`${isError ? 'icon-disabled' : ''}`} />
      <div className="market-selector__option__info">
        <span className={`label text-color--1 L1 ${isError ? 'text-color--3' : ''}`}>{market.baseAsset.symbol}</span>
        {loading && <span className="label label--secondary text-color--2">{APPROVE_IN_WALLET}</span>}
      </div>
      {isError && (
        <Tooltip
          open={hovered}
          width={200}
          yOffset={12}
          content={<span className="market-selector__tooltip-text">{MARKET_UNAVAILABLE}</span>}
        >
          <span className="market-selector__option__exclamation">
            <CircleExclamation className="svg--icon--3 market-selector__option__exclamation-icon" />
          </span>
        </Tooltip>
      )}
      {market.isNew && <span className="new-badge label label--secondary">{NEW}</span>}
      {isCurrentMarket && <CheckMark className="svg--supply" />}
      {loading && <TailSpin className="svg--spin" />}
    </>
  );

  if (isV2Market(market) && pathname === '/' && !isError) {
    // V2 market isn't supported so should link out to the V2 app
    return (
      <a
        key={market.baseAsset.symbol}
        className={`market-selector__option`}
        href={V2_URL}
        target="_blank"
        rel="noreferrer"
        onClick={onClick}
        {...hoverHandlers}
      >
        {content}
      </a>
    );
  }

  return (
    <div
      key={market.baseAsset.symbol}
      className={`market-selector__option`}
      aria-disabled={isError}
      onClick={onClick}
      {...hoverHandlers}
    >
      {content}
    </div>
  );
};

type SupportedMarketsProps = {
  currentMarket: MarketData | MarketDataLoaded | undefined;
  markets: MarketData[];
  pathname: string;
  onSelectMarket: (market: MarketData) => void;
};

const SupportedMarkets = ({ currentMarket, markets, pathname, onSelectMarket }: SupportedMarketsProps) => {
  const institutionalMarkets = markets.filter((market: MarketData) => market.institutional);
  const standardMarkets = markets.filter((market: MarketData) => !market.institutional);

  const renderMarket = (market: MarketData, index: number) => {
    const onClick = () => {
      onSelectMarket(market);
    };

    const isCurrentMarket = currentMarket === undefined ? false : areSameMarket(currentMarket, market);
    // Markets in the error status are shown but can't be picked
    const isError = market.status === 'error' || market.hasPinnedDeployment === false;
    return (
      <Fragment key={`${index}-${market.baseAsset}`}>
        {market.baseAsset.symbol === V2_MARKET_KEY && (
          <div className="legacy-wrapper">
            <label className="label label--secondary text-color--2">{LEGACY}</label>
          </div>
        )}
        <MarketOption
          key={market.marketAddress}
          isCurrentMarket={isCurrentMarket}
          isError={isError}
          market={market}
          pathname={pathname}
          onClick={(pathname === '/' && isV2Market(market)) || isCurrentMarket || isError ? () => undefined : onClick}
          loading={false} // TODO(mykelp): This actually needs to be handled properly
        />
      </Fragment>
    );
  };

  return (
    <div className={`market-selector__options`}>
      {institutionalMarkets.length > 0 && (
        <>
          <div className="legacy-wrapper">
            <label className="label label--secondary text-color--2">{INSTITUTIONAL}</label>
          </div>
          {institutionalMarkets.map(renderMarket)}
          <div className="legacy-wrapper">
            <label className="label label--secondary text-color--2">{MARKETS_SECTION}</label>
          </div>
        </>
      )}
      {standardMarkets.map(renderMarket)}
    </div>
  );
};

export default MarketSelector;
