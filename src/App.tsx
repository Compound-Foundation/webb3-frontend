import '../styles/main.scss';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';

import AlertBanner from '@components/AlertBanner';
import ConnectWalletModal from '@components/ConnectWalletModal';
import Footer from '@components/Footer';
import Header from '@components/Header';
import NetworkSwitchModal, { NetworkSwitchModalState } from '@components/NetworkSwitchModal';
import { SafeAutoConnect } from '@components/SafeAutoConnect';
import ScreeningErrorOverlay from '@components/ScreeningErrorOverlay';
import * as ActionQueueContextHelpers from '@contexts/ActionQueueContext';
import { CurrencyContextProvider } from '@contexts/CurrencyContext';
import RewardsStateContext from '@contexts/RewardsStateContext';
import { initializeContext, getSelectedMarketContext } from '@contexts/SelectedMarketContext';
import { useWeb3Context } from '@contexts/Web3Context';
import { queueScope, submissionScope, WrappedLendingContext } from '@contexts/WrappedLendingContext';
import { useEthersProvider } from '@helpers/ethersAdapter';
import { estimateGasForActions, getKeyForActions } from '@helpers/gasEstimator';
import { directActionsForRoute, isSingleActionRoute } from '@helpers/queuedExecution';
import { QueueSession, useActionQueue } from '@hooks/useActionQueue';
import { useCometState } from '@hooks/useCometState';
import { useGasEstimates } from '@hooks/useGasEstimates';
import { useLendingRoute } from '@hooks/useLendingRoute';
import { useRewardsState } from '@hooks/useRewardsState';
import { useSelectedMarketState } from '@hooks/useSelectedMarket';
import { useSubmissionStore } from '@hooks/useSubmissionStore';
import { useThemeManager } from '@hooks/useThemeManager';
import { delaysCometRefresh, useTransactionManager } from '@hooks/useTransactionManager';
import { useSignWhenReady, useWrappedAction } from '@hooks/useWrappedAction';
import { positionRefreshToken, useWrappedPosition } from '@hooks/useWrappedPosition';
import { newestReceiptBlock, useWriteWrappedState } from '@hooks/useWriteWrappedState';
import { Action, MarketDataLoaded, StateType } from '@types';

import { allExtensions } from './pages/extensions/helpers/list';
import { MerklRedirectModal, MerklRedirectModalProvider } from './pages/rewards/components/MerklRedirectModal';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function App({ Component, pageProps }: any) {
  const web3 = useWeb3Context();
  const [showConnectWalletModal, setShowConnectWalletModal] = useState(false);
  const [networkSwitchState, setNetworkSwitchState] = useState<NetworkSwitchModalState>(undefined);
  const [pendingSwitchChainId, setPendingSwitchChainId] = useState<number | null>(null);
  const selectedMarketState = useSelectedMarketState(web3);
  initializeContext(selectedMarketState);
  const SelectedMarketContext = getSelectedMarketContext();

  const location = useLocation();
  const showReadOnlyMarket =
    selectedMarketState.readOnlyMarket !== undefined &&
    (location.pathname === '/' ||
      location.pathname.startsWith('/extensions') ||
      location.pathname.startsWith('/markets/'));

  const {
    transactions,
    settledTransactions,
    walletFailure,
    restoredSession,
    addTransaction,
    submitTransaction,
    clearTransactions,
  } = useTransactionManager(web3);
  const { rewardsState, refreshOldRewards } = useRewardsState(web3, transactions);
  const { theme, setTheme } = useThemeManager();
  const themeRef = useRef(theme);

  useEffect(() => {
    const body = document.getElementsByTagName('body')[0];
    body.classList.add('theme');
    body.classList.remove(`theme--${themeRef.current.toLowerCase()}`);
    body.classList.add(`theme--${theme.toLowerCase()}`);
    themeRef.current = theme;
  }, [theme]);

  // Update the document/tab title upon navigating to a new page.
  useEffect(() => {
    if (location.pathname.startsWith('/')) {
      document.title = 'Compound | Dashboard';
    }
    if (location.pathname.startsWith('/markets')) {
      document.title = 'Compound | Markets';
    }
    if (location.pathname.startsWith('/extensions')) {
      document.title = 'Compound | Extensions';
    }
    if (location.pathname.startsWith('/rewards')) {
      document.title = 'Compound | Rewards';
    }

    const extensionPathRegex = new RegExp('^\\/extensions\\/([a-zA-Z0-9-_]+)');
    const pathMatch = location.pathname.match(extensionPathRegex);
    if (pathMatch !== null) {
      const [extensionId] = pathMatch.slice(1);
      const maybeExtension = allExtensions.find((extension) => extension.id === extensionId);
      if (maybeExtension) {
        document.title = `Compound | ${maybeExtension.name}`;
      }
    }
  }, [location.pathname]);

  const cometState = useCometState(web3, selectedMarketState.selectedMarket, transactions, rewardsState);
  initializeContext(selectedMarketState);

  const lendingRoute = useLendingRoute(selectedMarketState.selectedMarket[1]);
  const wrappedChainProvider = useEthersProvider({
    chainId: lendingRoute.kind === 'wrapped' ? lendingRoute.chainId : undefined,
  });
  const wrappedAction = useWrappedAction({
    session: {
      route: lendingRoute,
      account: web3.write.account,
      chainId: web3.write.chainId,
      screeningStatus: web3.screeningStatus,
      provider: web3.write.provider,
    },
    manager: {
      transactions,
      settledTransactions,
      walletFailure,
      restoredSession,
      submitTransaction,
    },
    readProvider: wrappedChainProvider,
  });
  // A wrapper action starts from the user's press of Approve & Add or Submit Transaction, which
  // confirms it, so each step is signed once it is ready, after its checks.
  useSignWhenReady(wrappedAction);
  const wrappedPosition = useWrappedPosition({
    route: lendingRoute,
    account: web3.write.account,
    provider: wrappedChainProvider,
    // Read again whenever a transaction is added or settles, such as a wrapped supply's approval,
    // from a block that shows the account's newest settled wrapper transaction.
    refreshToken: positionRefreshToken(transactions, settledTransactions),
    isSettling: transactions.some(delaysCometRefresh),
    minBlock: newestReceiptBlock(wrappedAction.recovered.settled),
  });
  const wrappedWrite = useWriteWrappedState({
    action: wrappedAction,
    route: lendingRoute,
    readProvider: wrappedChainProvider,
    baseSymbol: selectedMarketState.selectedMarket[1]?.baseAsset.symbol,
  });

  const handleRequestNetworkSwitch = (fromChainId: number, toChainId: number, description?: string) => {
    setNetworkSwitchState({
      fromChainId,
      toChainId,
      description,
      onRequestClose: () => {
        setNetworkSwitchState(undefined);
        setPendingSwitchChainId(null);
      },
    });
    setPendingSwitchChainId(toChainId);
  };

  const handleSwitchNetwork = async () => {
    if (pendingSwitchChainId !== null) {
      await web3.switchWriteNetwork(pendingSwitchChainId);
      setNetworkSwitchState(undefined);
      setPendingSwitchChainId(null);
    }
  };

  // The queue and its gas estimates belong to the wallet session they were made in.
  const walletSession: QueueSession = {
    account: web3.write.account,
    connector: web3.write.connector?.uid,
    status: web3.write.status,
  };
  // The estimates also belong to the wallet's network, which the queue survives.
  const { estimatedGasMap, addEstimate } = useGasEstimates({
    session: walletSession,
    walletChainId: web3.write.chainId,
    market: selectedMarketState.selectedMarket[1],
  });

  // Wallet connect for mobile requires that we pre-estimate gas for
  // transactions before they are submitted for better UX. On the wrapped route
  // only the actions sent to Comet or the Bulker are estimated here: the
  // wrapper action estimates each of its own steps just before it is signed.
  const preEstimateGas = (queuedActions: Action[]) => {
    const actions = directActionsForRoute(lendingRoute, queuedActions);
    if (
      actions.length > 0 &&
      selectedMarketState.selectedMarket[0] == StateType.Hydrated &&
      cometState[0] == StateType.Hydrated
    ) {
      const actionsKey = getKeyForActions(actions);
      if (!estimatedGasMap.has(actionsKey) || estimatedGasMap.get(actionsKey) === 0) {
        addEstimate(
          actionsKey,
          estimateGasForActions(
            web3,
            selectedMarketState.selectedMarket[1] as MarketDataLoaded,
            cometState[1].baseAsset,
            cometState[1].collateralAssets,
            actions,
          ),
        );
      }
    }
  };

  const actionQueue = useActionQueue(
    selectedMarketState.selectedMarket,
    (actions: Action[]) => {
      preEstimateGas(actions);
    },
    walletSession,
    isSingleActionRoute(lendingRoute),
  );

  // A change of the wallet's network keeps the queue but drops its estimates. This effect then
  // estimates the kept queue again on the new network, under its usual conditions: no transaction
  // is tracked, and the market and Comet state are loaded.
  useEffect(() => {
    // If a user hasn't enabled bulker then they first have to enable bulker
    // while they have actions in the queue so this catches that flow.
    if (
      transactions.length === 0 &&
      selectedMarketState.selectedMarket[0] == StateType.Hydrated &&
      cometState[0] == StateType.Hydrated
    ) {
      const actionsInQueue = actionQueue.getActions(
        cometState[1].baseAsset,
        cometState[1].collateralAssets,
        rewardsState,
      );
      preEstimateGas(actionsInQueue);
    }
  }, [transactions, selectedMarketState.selectedMarket[0], cometState[0], rewardsState[0], web3.write.chainId]);

  // The queued submission and the wrapper action it started live here, with the lifecycle, so they
  // survive the dashboard's unmount. The submission belongs to its scope, the wallet's network
  // included, and a change of scope drops it whichever page is shown. The wrapper action it started
  // is followed until its last step's outcome is known, across a change of network, and its queue
  // entry is held until then.
  const selectedMarket = selectedMarketState.selectedMarket[1];
  const marketIdentity =
    selectedMarket === undefined
      ? undefined
      : { chainId: selectedMarket.chainInformation.chainId, cometAddress: selectedMarket.marketAddress };
  const submissionStore = useSubmissionStore({
    scope: submissionScope(web3.write, marketIdentity),
    queueScope: queueScope(web3.write, marketIdentity),
    transactions,
    settledTransactions,
    removeAction: actionQueue.removeAction,
  });
  const wrappedLending = {
    route: lendingRoute,
    position: wrappedPosition.state,
    retry: wrappedPosition.retry,
    action: wrappedAction,
    write: wrappedWrite,
    submission: submissionStore,
  };

  ActionQueueContextHelpers.initializeContext(actionQueue);
  const ActionQueueContext = ActionQueueContextHelpers.getActionQueueContext();

  return (
    <SelectedMarketContext.Provider value={selectedMarketState}>
      <RewardsStateContext.Provider value={rewardsState}>
        <ActionQueueContext.Provider value={actionQueue}>
          <CurrencyContextProvider>
            <MerklRedirectModalProvider>
              <SafeAutoConnect />
              <AlertBanner web3={web3} />
              <MerklRedirectModal web3={web3} />
              <Header
                web3={web3}
                transactions={transactions}
                clearTransactions={() => {
                  clearTransactions();
                  actionQueue.clearActions();
                }}
                onConnectWalletClick={() => {
                  setShowConnectWalletModal(true);
                }}
                onWalletDisconnect={() => {
                  web3.disconnectWallet();
                }}
                onRewardsOpen={refreshOldRewards}
              />
              <ConnectWalletModal
                isOpen={showConnectWalletModal}
                onRequestClose={() => {
                  setNetworkSwitchState(undefined);
                  setShowConnectWalletModal(false);
                }}
                onSelectConnector={(connector) => {
                  web3.connectWallet(connector);
                  setShowConnectWalletModal(false);
                }}
              />
              <NetworkSwitchModal state={networkSwitchState} onSwitchNetwork={handleSwitchNetwork} />
              <div className="app-content">
                <WrappedLendingContext.Provider value={wrappedLending}>
                  {showReadOnlyMarket ? (
                    <div className="panel" role="status">
                      Transactions are unavailable for this market. <Link to="/markets">View market summaries</Link>
                    </div>
                  ) : (
                    <Component
                      transactions={transactions}
                      web3={web3}
                      addTransaction={addTransaction}
                      theme={theme}
                      cometState={cometState}
                      setShowConnectWalletModal={setShowConnectWalletModal}
                      switchWriteNetwork={(chainId: number, description?: string) => {
                        if (web3.write.chainId) {
                          handleRequestNetworkSwitch(web3.write.chainId, chainId, description);
                          return;
                        }

                        web3.switchWriteNetwork(chainId);
                      }}
                      estimatedGasMap={estimatedGasMap}
                      {...pageProps}
                    />
                  )}
                </WrappedLendingContext.Provider>
                <ScreeningErrorOverlay screeningStatus={web3.screeningStatus} />
              </div>
              <Footer theme={theme} setTheme={setTheme} />
              <div id="overlay"></div>
            </MerklRedirectModalProvider>
          </CurrencyContextProvider>
        </ActionQueueContext.Provider>
      </RewardsStateContext.Provider>
    </SelectedMarketContext.Provider>
  );
}

export default App;
