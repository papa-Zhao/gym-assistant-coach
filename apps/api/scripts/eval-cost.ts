// USD per million tokens for gemini-3.8-flash. Input/output are the promotional
// rates valid until 2026-12-31. Cache read is an assumed 0.1x of input, not a
// published rate; cache write is free. Estimate only.
const INPUT_PRICE = 0.75;
const PRICE_PER_MTOK = {
  input: INPUT_PRICE,
  output: 3.75,
  cacheRead: INPUT_PRICE * 0.1,
  cacheWrite: 0,
};

interface Usage {
  input: number;
  output: number;
  cacheRead: number;
  cacheCreation: number;
}

/** Estimated USD cost of one request's token usage. */
export function usageCost(u: Usage): number {
  return (
    (u.input * PRICE_PER_MTOK.input +
      u.output * PRICE_PER_MTOK.output +
      u.cacheRead * PRICE_PER_MTOK.cacheRead +
      u.cacheCreation * PRICE_PER_MTOK.cacheWrite) /
    1_000_000
  );
}
