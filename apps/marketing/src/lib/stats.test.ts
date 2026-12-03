import { describe, expect, it } from "vite-plus/test";

import { formatGithubStars } from "./stats";

describe("formatGithubStars", () => {
  it("omits counts below 10", () => {
    expect(formatGithubStars(0)).toBeNull();
    expect(formatGithubStars(9)).toBeNull();
  });

  it("formats counts between 10 and 999 verbatim", () => {
    expect(formatGithubStars(10)).toBe("10");
    expect(formatGithubStars(999)).toBe("999");
  });

  it("formats counts of 1000 and above in thousands", () => {
    expect(formatGithubStars(1000)).toBe("1k+");
    expect(formatGithubStars(1200)).toBe("1k+");
    expect(formatGithubStars(25400)).toBe("25k+");
  });
});
