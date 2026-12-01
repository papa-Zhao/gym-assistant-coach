import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Every LIFF path serves index.html through a rewrite. If a client caches that
// HTML past a deploy, it asks for a bundle that no longer exists and stays on
// the splash screen.
const { hosting } = JSON.parse(
  readFileSync(
    join(import.meta.dirname, "..", "..", "..", "firebase.json"),
    "utf8",
  ),
) as {
  hosting: {
    rewrites: { source: string; destination: string }[];
    headers: { source: string; headers: { key: string; value: string }[] }[];
  };
};

describe("firebase hosting", () => {
  it("makes every page revalidate, not only /index.html", () => {
    // The assets rule comes after the catch-all so that it overrides it.
    expect(hosting.headers.map((h) => [h.source, h.headers[0]?.value])).toEqual(
      [
        ["**", "no-cache"],
        ["/assets/**", "public,max-age=31536000,immutable"],
      ],
    );
  });

  it("never answers a missing asset with index.html", () => {
    expect(hosting.rewrites).toEqual([
      { source: "!/assets/**", destination: "/index.html" },
    ]);
  });
});
