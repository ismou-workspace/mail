import { dkimSign } from 'mailauth';
import { prependHeaders } from '../emails/raw-headers';

/** The email signed by its domain's key (relaxed canonicalization, RSA-SHA256). */
export async function signEmail(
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
      `The email could not be signed: ${result.errors.map((error) => JSON.stringify(error)).join('; ')}`,
    );
  }
  return prependHeaders(raw, result.signatures);
}
