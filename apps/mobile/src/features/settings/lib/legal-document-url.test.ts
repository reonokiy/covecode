import { describe, expect, it } from "vite-plus/test";

import { isLegalDocumentUrl } from "./legal-document-url";

describe("isLegalDocumentUrl", () => {
  it.each([
    "https://cove.nokiy.net/privacy-policy",
    "https://cove.nokiy.net/privacy-policy/",
    "https://cove.nokiy.net/legal/",
  ])("accepts official CoveCode legal document URL: %s", (url) => {
    expect(isLegalDocumentUrl(url)).toBe(true);
  });

  it.each(["https://example.com/legal", "javascript:alert(1)"])(
    "rejects a URL outside the legal-document allowlist: %s",
    (url) => {
      expect(isLegalDocumentUrl(url)).toBe(false);
    },
  );
});
