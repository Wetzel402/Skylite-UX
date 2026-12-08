import { describe, expect, it } from "vitest";

import { toLoggableError } from "../../../../server/utils/errors";

describe("toLoggableError", () => {
  it("omits OAuth request config that can contain refresh tokens and secrets", () => {
    const error = {
      message: "invalid_client",
      code: 401,
      status: 401,
      config: {
        data: new URLSearchParams({
          refresh_token: "rtoken-secret",
          client_id: "cid",
          client_secret: "csecret",
          grant_type: "refresh_token",
        }),
        headers: {
          Authorization: "Bearer access-token-secret",
        },
      },
      response: {
        status: 401,
        data: {
          error: "invalid_client",
          error_description: "The OAuth client was not found.",
        },
      },
    };

    const logged = toLoggableError(error);
    const serialized = JSON.stringify(logged);

    expect(logged).toEqual({
      message: "invalid_client",
      code: 401,
      status: 401,
      responseStatus: 401,
      response: {
        error: "invalid_client",
        error_description: "The OAuth client was not found.",
      },
    });
    expect(serialized).not.toContain("rtoken-secret");
    expect(serialized).not.toContain("csecret");
    expect(serialized).not.toContain("access-token-secret");
    expect(serialized).not.toContain("Authorization");
  });
});
