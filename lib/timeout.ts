/**
 * Hard deadline for anything that talks to another server. AbortSignal.timeout covers waiting for a
 * response, but a server that trickles its body slowly can outlast it — this always gives up.
 */
export async function within<T>(ms: number, work: (signal: AbortSignal) => Promise<T>, onTimeout: () => T, label = ''): Promise<T> {
  const ctrl = new AbortController();
  const started = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>((resolve) => {
    timer = setTimeout(() => {
      ctrl.abort();
      console.warn(`[timeout] gave up after ${ms / 1000}s: ${label || 'site audit'}`);
      resolve(onTimeout());
    }, ms);
  });
  try {
    return await Promise.race([work(ctrl.signal), timeout]);
  } finally {
    clearTimeout(timer);
    const took = Date.now() - started;
    if (label && took > 15_000 && took < ms) console.warn(`[slow] ${Math.round(took / 1000)}s: ${label}`);
  }
}
