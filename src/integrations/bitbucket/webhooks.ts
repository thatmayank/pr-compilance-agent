import crypto from "node:crypto";

/**
 * Verify Bitbucket webhook HMAC-SHA256 signature.
 *
 * Bitbucket sends the signature in the `x-hub-signature` header as
 * "sha256=<hex>". We recompute the HMAC over the raw request body
 * and compare using timing-safe equality.
 *
 * Returns true if:
 *   - signature is valid, OR
 *   - no secret is configured (dev/local mode — skips verification)
 *
 * Returns false if:
 *   - secret is configured but header is missing
 *   - signature does not match
 *   - signature and expected have different byte lengths
 */
export function verifyBitbucketSignature(
  rawBody: string | Buffer,
  headerSignature: string | undefined,
  secret: string,
): boolean {
  // In dev environments the webhook secret may be empty — skip verification
  if (!secret) return true;

  if (!headerSignature) return false;

  const body =
    typeof rawBody === "string" ? rawBody : rawBody.toString("utf-8");
  const expected =
    "sha256=" +
    crypto.createHmac("sha256", secret).update(body).digest("hex");

  // timingSafeEqual requires equal-length buffers
  const sigBuf = Buffer.from(headerSignature);
  const expBuf = Buffer.from(expected);

  if (sigBuf.length !== expBuf.length) return false;

  return crypto.timingSafeEqual(sigBuf, expBuf);
}
