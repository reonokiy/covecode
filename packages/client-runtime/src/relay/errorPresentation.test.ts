import { RelayEnvironmentLinkLimitExceededError } from "@t3tools/contracts/relay";
import { describe, expect, it } from "@effect/vitest";

import { markedTextEnglish } from "../errors/translatable.ts";
import { relayProtectedErrorText } from "./errorPresentation.ts";

describe("relayProtectedErrorText", () => {
  it("formats tunnel limit exceeded errors without T3 Chat upgrade copy", () => {
    const error = new RelayEnvironmentLinkLimitExceededError({
      code: "environment_link_limit_exceeded",
      maxTunnels: 3,
      traceId: "trace-1",
    });

    const message = markedTextEnglish(relayProtectedErrorText(error));
    expect(message).toBe(
      "Relay refused the link: this account already has its maximum of 3 managed tunnels. Unlink an environment to free one up.",
    );
    expect(message).not.toContain("T3 Chat");
  });
});
