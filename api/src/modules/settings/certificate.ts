import { X509Certificate } from 'node:crypto';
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
 * checks no certificate). It follows the server's name.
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
