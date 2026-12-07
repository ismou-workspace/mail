import { dkimSign } from 'mailauth';
import { prependHeaders } from '../messages/raw-headers';

/** The message signed by its domain's key (relaxed canonicalization, RSA-SHA256). */
export async function signMessage(
  raw: Buffer,
  key: { domain: string; selector: string; privateKey: string },
): Promise<Buffer> {
  const result = await dkimSign(raw, {
    canonicalization: 'relaxed/relaxed',
    algorithm: 'rsa-sha256',
    signatureData: [
      { signingDomain: key.domain, selector: key.selector, privateKey: key.privateKey },
    ],
  });
  if (result.errors.length > 0 || !result.signatures) {
    throw new Error(
      `The message could not be signed: ${result.errors.map((error) => JSON.stringify(error)).join('; ')}`,
    );
  }
  return prependHeaders(raw, result.signatures);
}
