import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import '@testing-library/jest-dom';

import RewardsStateContext from '@contexts/RewardsStateContext';
import { getHistoricalMarketSummaryEndpoint } from '@helpers/urls';
import { StateType } from '@types';

import { mockWeb3 } from '../../../../__tests__/mocks/mockWeb3';
import { rest, server } from '../../../../handlers/server';
import MarketOverview from '../index';

jest.mock('@contexts/Web3Context', () => ({ useWeb3Context: () => mockWeb3 }));
jest.mock('@helpers/institutionalWhitelistedSupply', () => ({
  ...jest.requireActual('@helpers/institutionalWhitelistedSupply'),
  queryWhitelistedSupply: () => Promise.resolve(undefined),
}));

const UNAVAILABLE = 'Market history is temporarily unavailable.';

const renderPage = () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retryDelay: 1 } } });
  return render(
    <MemoryRouter initialEntries={['/markets']}>
      <QueryClientProvider client={queryClient}>
        <RewardsStateContext.Provider value={[StateType.Hydrated, []]}>
          <MarketOverview />
        </RewardsStateContext.Provider>
      </QueryClientProvider>
    </MemoryRouter>
  );
};

// jsdom has no element scrolling
Element.prototype.scrollTo = jest.fn();

const chartArea = (container: HTMLElement) => container.querySelector('.market-overview-history-panel__graph');

test('shows the table under the chart skeleton while the history is pending', async () => {
  server.use(rest.get(getHistoricalMarketSummaryEndpoint(), () => new Promise<undefined>(() => undefined)));
  const { container } = renderPage();

  expect(await screen.findByText('Ethereum')).toBeInTheDocument();
  expect(chartArea(container)?.querySelector('.placeholder-content')).toBeInTheDocument();
  expect(screen.queryByText(UNAVAILABLE)).not.toBeInTheDocument();
});

test.each([
  ['is empty', 200, []],
  ['fails', 500, { error: 'internal' }],
  ['is malformed', 200, { error: 'internal' }],
])('keeps the chart area and says so when the history %s', async (_name, status, body) => {
  server.use(
    rest.get(getHistoricalMarketSummaryEndpoint(), (_req, res, ctx) => res(ctx.status(status), ctx.json(body)))
  );
  const { container } = renderPage();

  expect(await screen.findByText(UNAVAILABLE)).toBeInTheDocument();
  expect(chartArea(container)).toContainElement(screen.getByText(UNAVAILABLE));
  expect(screen.getByText('Ethereum')).toBeInTheDocument();
});

test('replaces the skeleton with the chart once the history arrives', async () => {
  const { container } = renderPage();

  expect(await screen.findByText('Total Supply')).toBeInTheDocument();
  expect(container.querySelectorAll('.market-overview-history-panel__parent-bar')).toHaveLength(30);
  expect(screen.queryByText(UNAVAILABLE)).not.toBeInTheDocument();
});
