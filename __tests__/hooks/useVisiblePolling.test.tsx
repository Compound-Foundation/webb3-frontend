import { act, renderHook } from '@testing-library/react';

import { useVisiblePolling } from '@hooks/useVisiblePolling';

import { setTabVisibility } from '../mocks/tabVisibility';

const INTERVAL = 40_000;

const advance = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const show = () => act(async () => setTabVisibility('visible'));
const hide = () => act(async () => setTabVisibility('hidden'));

type Read = () => Promise<boolean | undefined> | undefined;

async function renderPolling(read: Read, isSettling = false) {
  const view = renderHook((props: { isSettling: boolean }) => useVisiblePolling(read, INTERVAL, props), {
    initialProps: { isSettling },
  });
  await act(async () => view.result.current());
  return view;
}

describe('useVisiblePolling', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => {
    setTabVisibility('visible');
    jest.useRealTimers();
  });

  it('reads on every interval while visible and never while hidden', async () => {
    const read = jest.fn(async () => true);
    await renderPolling(read);
    await advance(INTERVAL * 3);
    expect(read).toHaveBeenCalledTimes(4);

    await hide();
    await advance(INTERVAL * 30);
    expect(read).toHaveBeenCalledTimes(4);
  });

  it('reads once at once on return when the last read is older than an interval, then a full interval later', async () => {
    const read = jest.fn(async () => true);
    await renderPolling(read);
    await hide();
    await advance(INTERVAL * 2 - 1_000);

    await show();
    expect(read).toHaveBeenCalledTimes(2);
    await advance(INTERVAL - 1);
    expect(read).toHaveBeenCalledTimes(2);
    await advance(1);
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('does not read on return while the last read is recent', async () => {
    const read = jest.fn(async () => true);
    await renderPolling(read);
    await hide();
    await advance(INTERVAL - 1_000);
    await show();
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('measures age from the last successful read, not the last attempt', async () => {
    const read = jest.fn(async () => true);
    await renderPolling(read);
    read.mockResolvedValueOnce(false);
    await advance(INTERVAL);
    expect(read).toHaveBeenCalledTimes(2);

    await hide();
    await advance(5_000);
    await show();
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('retries a failed catch-up after 5, 10 and 20 seconds, and stops once one succeeds', async () => {
    const read = jest.fn(async () => true);
    await renderPolling(read);
    await hide();
    await advance(INTERVAL * 5);
    read.mockResolvedValue(false);

    await show();
    expect(read).toHaveBeenCalledTimes(2);
    await advance(5_000);
    expect(read).toHaveBeenCalledTimes(3);
    await advance(10_000);
    expect(read).toHaveBeenCalledTimes(4);
    read.mockResolvedValue(true);
    await advance(20_000);
    expect(read).toHaveBeenCalledTimes(5);
    await advance(INTERVAL - 1);
    expect(read).toHaveBeenCalledTimes(5);
  });

  it('retries after a read that rejects, and passes the rejection on', async () => {
    const read = jest.fn<ReturnType<Read>, []>(async () => true);
    await renderPolling(read);
    await hide();
    await advance(INTERVAL * 5);
    // A stand-in for the rejected promise, so that the test sees what the hook throws on.
    const error = new Error('offline');
    let passedOn: unknown;
    const rejected = {
      then: (_onRead: unknown, onError: (reason: unknown) => void) => {
        try {
          onError(error);
        } catch (thrown) {
          passedOn = thrown;
        }
      },
    } as unknown as Promise<boolean>;
    read.mockReturnValueOnce(rejected);

    await show();
    expect(passedOn).toBe(error);
    expect(read).toHaveBeenCalledTimes(2);
    await advance(5_000);
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('does not retry while hidden, and catches up on the next return', async () => {
    const read = jest.fn(async () => true);
    await renderPolling(read);
    await hide();
    await advance(INTERVAL * 5);
    read.mockResolvedValue(false);
    await show();
    await hide();
    await advance(INTERVAL * 5);
    expect(read).toHaveBeenCalledTimes(2);
    await show();
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('does not start a second read on return while one is in flight', async () => {
    let resolve: (value: boolean) => void = () => undefined;
    const read = jest.fn(() => new Promise<boolean>((done) => (resolve = done)));
    await hide();
    await renderPolling(read);
    await show();
    expect(read).toHaveBeenCalledTimes(1);

    await act(async () => resolve(false));
    await advance(5_000);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('leaves the catch-up to the read that follows a settling transaction, and retries that one', async () => {
    const read = jest.fn(async () => true);
    const { result, rerender } = await renderPolling(read, true);
    await hide();
    await advance(INTERVAL * 5);
    await show();
    expect(read).toHaveBeenCalledTimes(1);

    read.mockResolvedValueOnce(false);
    rerender({ isSettling: false });
    await act(async () => result.current());
    expect(read).toHaveBeenCalledTimes(2);
    await advance(5_000);
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('does not count a read from before the latest request as fresh', async () => {
    const pending: ((value: boolean) => void)[] = [];
    const read = jest.fn(() => new Promise<boolean>((done) => pending.push(done)));
    const { result } = await renderPolling(read);
    await act(async () => result.current());
    await act(async () => pending[1](false));
    await act(async () => pending[0](true));

    await hide();
    await show();
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('removes its listener and timers on unmount', async () => {
    const read = jest.fn(async () => false);
    const { unmount } = await renderPolling(read);
    await hide();
    await advance(INTERVAL * 5);
    await show();
    expect(read).toHaveBeenCalledTimes(2);

    unmount();
    // Lets React finish its own zero-delay work.
    await advance(0);
    expect(jest.getTimerCount()).toBe(0);
    await hide();
    await advance(INTERVAL * 5);
    await show();
    expect(read).toHaveBeenCalledTimes(2);
  });
});
