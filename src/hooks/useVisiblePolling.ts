import { useCallback, useEffect, useRef } from 'react';

const FIRST_RETRY_MS = 5_000;

/**
 * Calls `read` every `interval` while the tab is visible. Ticks are skipped while it is hidden. On
 * return, the data is read at once if the last successful read started more than one interval ago,
 * and a failed catch-up is retried after 5 seconds, then 10, and so on up to the interval.
 *
 * `read` resolves to true once it read, or to false if the read failed. A rejection is a failure as
 * well, and is passed on. It gives undefined when there was nothing to read.
 *
 * The returned function reads now, hidden or not. The caller uses it for the first read, and whenever
 * the source changed or a transaction settled: a read from before that no longer counts as fresh.
 *
 * `isSettling` says that a transaction is pending, after which the caller reads again. A catch-up is
 * left to that read, or to the next tick, so that the data is not read twice.
 */
export function useVisiblePolling(
  read: () => Promise<boolean | undefined> | undefined,
  interval: number,
  { isSettling = false, onReturn }: { isSettling?: boolean; onReturn?: () => void } = {}
): () => void {
  const live = useRef({ read, isSettling, onReturn });
  live.current = { read, isSettling, onReturn };

  // When the last successful read started, or undefined if none has succeeded since `readNow`.
  const freshAt = useRef<number>();
  const inFlight = useRef<{ startedAt: number }>();
  // Counts `readNow` calls, so that a read started before the latest one does not count.
  const generation = useRef(0);
  // How many reads failed since the return, or undefined when no catch-up is owed.
  const failures = useRef<number>();
  const intervalId = useRef<ReturnType<typeof setInterval>>();
  const retryId = useRef<ReturnType<typeof setTimeout>>();

  const start = useCallback(() => {
    const request = { startedAt: Date.now() };
    const requestGeneration = generation.current;
    const reading = live.current.read();
    if (reading === undefined) return;
    inFlight.current = request;

    const finish = (isRead: boolean | undefined) => {
      if (inFlight.current === request) inFlight.current = undefined;
      if (requestGeneration !== generation.current) return;
      if (isRead) {
        freshAt.current = Math.max(freshAt.current ?? 0, request.startedAt);
        failures.current = undefined;
        clearTimeout(retryId.current);
      } else if (isRead === false && failures.current !== undefined) {
        const delay = FIRST_RETRY_MS * 2 ** failures.current++;
        clearTimeout(retryId.current);
        // From here on the ticks retry often enough.
        if (delay < interval) retryId.current = setTimeout(catchUp, delay);
      }
    };
    reading.then(finish, (error) => {
      finish(false);
      throw error;
    });
  }, [interval]);

  const restartInterval = useCallback(() => {
    clearInterval(intervalId.current);
    intervalId.current = setInterval(() => {
      if (document.visibilityState !== 'hidden') start();
    }, interval);
  }, [interval, start]);

  const catchUp = useCallback(() => {
    const isRecent = (startedAt: number | undefined) => startedAt !== undefined && Date.now() - startedAt <= interval;
    if (document.visibilityState === 'hidden' || isRecent(freshAt.current)) return;
    failures.current ??= 0;
    if (isRecent(inFlight.current?.startedAt)) return;
    if (live.current.isSettling && freshAt.current !== undefined) return;
    restartInterval();
    start();
  }, [interval, start, restartInterval]);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') return;
      live.current.onReturn?.();
      failures.current = undefined;
      catchUp();
    };
    restartInterval();
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      clearInterval(intervalId.current);
      clearTimeout(retryId.current);
      // A read still in flight must not schedule a retry.
      generation.current++;
    };
  }, [catchUp, restartInterval]);

  return useCallback(() => {
    generation.current++;
    freshAt.current = undefined;
    inFlight.current = undefined;
    clearTimeout(retryId.current);
    restartInterval();
    start();
  }, [start, restartInterval]);
}
