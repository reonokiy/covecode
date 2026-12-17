import { describe, expect, it } from "@effect/vitest";

import { classifyEndpointResponse } from "./endpointFailure.ts";

describe("classifyEndpointResponse", () => {
  it.each([
    [530, "error code: 1033", "invalid_response"],
    [530, "error code: 1016", "invalid_response"],
    [502, JSON.stringify({ error: "tunnel_unavailable" }), "tunnel_down"],
    [502, JSON.stringify({ error: "libp2p_disabled" }), "tunnel_down"],
    [502, JSON.stringify({ error: "tunnel_upstream_failed" }), "origin_unreachable"],
    [502, "Bad Gateway", "origin_unreachable"],
    [503, "", "origin_unreachable"],
    [521, "error code: 521", "invalid_response"],
    [504, "", "timeout"],
    [526, "", "invalid_response"],
    [404, "Not Found", "invalid_response"],
  ] as const)("maps HTTP %i with body %j to %s", (status, body, expected) => {
    expect(classifyEndpointResponse(status, body)).toBe(expected);
  });
});
