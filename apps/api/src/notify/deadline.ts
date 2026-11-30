/** A rejecting timer whose handle the caller clears once the race is over. */
export const deadline = (ms: number) => {
  let handle: NodeJS.Timeout | undefined;
  const promise = new Promise<never>((_, reject) => {
    handle = setTimeout(() => reject(new Error("timeout")), ms);
  });
  // Never an unhandled rejection, even if nothing awaits the promise in time.
  promise.catch(() => {});
  return { promise, clear: () => clearTimeout(handle) };
};
