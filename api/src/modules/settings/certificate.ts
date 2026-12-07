import { createPrivateKey, X509Certificate } from 'node:crypto';
import { generate } from 'selfsigned';

/** The certificate the server offers with STARTTLS. */
export interface ServerCertificate {
  certificate: string;
  key: string;
}

export interface CertificateDescription {
  subject: string;
  expiresAt: Date;
}

/**
 * A certificate of the server's own for `hostname`: senders encrypt with it (opportunistic TLS
 * checks no certificate), which a set one may replace.
 */
export async function selfSignedCertificate(hostname: string): Promise<ServerCertificate> {
  const notAfterDate = new Date();
  notAfterDate.setFullYear(notAfterDate.getFullYear() + 10);
  const generated = await generate([{ name: 'commonName', value: hostname }], {
    keySize: 2048,
    algorithm: 'sha256',
    notAfterDate,
    extensions: [{ name: 'subjectAltName', altNames: [{ type: 2, value: hostname }] }],
  });
  return { certificate: generated.cert, key: generated.private };
}

export function describeCertificate(certificate: string): CertificateDescription {
  const x509 = new X509Certificate(certificate);
  return {
    subject: x509.subject.replace(/\n/g, ', '),
    expiresAt: new Date(x509.validTo),
  };
}

/** A certificate and key set by an administrator, checked: why not, otherwise. */
export function certificateProblem({ certificate, key }: ServerCertificate): string | null {
  try {
    const x509 = new X509Certificate(certificate);
    if (!x509.checkPrivateKey(createPrivateKey(key))) {
      return 'The key does not belong to the certificate.';
    }
    if (new Date(x509.validTo).getTime() < Date.now()) return 'The certificate has expired.';
    return null;
  } catch {
    return 'Expected a certificate and its private key, in PEM.';
  }
}
