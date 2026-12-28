import type { MailDnsHost } from '@ismou-workspace/mail-contracts/api';
import { normalizeName } from './dns-resolver';

interface KnownHost {
  name: string;
  /** Name servers end with one of these. */
  servers: string[];
  /** Its page managing DNS records: `{zone}` stands for the zone. */
  url: string | null;
}

/** DNS hosts many domains live at: their name servers, and where their records are set. */
const KNOWN_HOSTS: KnownHost[] = [
  { name: 'Cloudflare', servers: ['.ns.cloudflare.com'], url: 'https://dash.cloudflare.com/' },
  {
    name: 'GoDaddy',
    servers: ['.domaincontrol.com'],
    url: 'https://dcc.godaddy.com/control/dnsmanagement?domainName={zone}',
  },
  {
    name: 'OVHcloud',
    servers: ['.ovh.net', '.ovh.ca', '.anycast.me'],
    url: 'https://www.ovh.com/manager/#/web/domain/{zone}/zone',
  },
  { name: 'Gandi', servers: ['.gandi.net'], url: 'https://admin.gandi.net/' },
  {
    name: 'Namecheap',
    servers: ['.registrar-servers.com'],
    url: 'https://ap.www.namecheap.com/Domains/DomainControlPanel/{zone}/advancedns',
  },
  {
    name: 'IONOS',
    servers: ['.ui-dns.com', '.ui-dns.de', '.ui-dns.org', '.ui-dns.biz'],
    url: 'https://my.ionos.com/domains',
  },
  {
    name: 'Squarespace',
    servers: ['.squarespacedns.com'],
    url: 'https://account.squarespace.com/domains/managed/{zone}/dns/dns-settings',
  },
  {
    name: 'Google Cloud DNS',
    servers: ['.googledomains.com'],
    url: 'https://console.cloud.google.com/net-services/dns/zones',
  },
  {
    name: 'Amazon Route 53',
    servers: ['.awsdns-'],
    url: 'https://console.aws.amazon.com/route53/v2/hostedzones',
  },
  {
    name: 'Azure DNS',
    servers: ['.azure-dns.com', '.azure-dns.net', '.azure-dns.org', '.azure-dns.info'],
    url: 'https://portal.azure.com/#browse/Microsoft.Network%2FdnsZones',
  },
  {
    name: 'DigitalOcean',
    servers: ['.digitalocean.com'],
    url: 'https://cloud.digitalocean.com/networking/domains/{zone}',
  },
  {
    name: 'Hetzner',
    servers: ['.ns.hetzner.com', '.ns.hetzner.de', '.your-server.de'],
    url: 'https://dns.hetzner.com/',
  },
  { name: 'Vercel', servers: ['.vercel-dns.com'], url: 'https://vercel.com/dashboard/domains' },
  { name: 'Porkbun', servers: ['.porkbun.com'], url: 'https://porkbun.com/account/domainsSpeedy' },
  {
    name: 'Name.com',
    servers: ['.name.com'],
    url: 'https://www.name.com/account/domain/details/{zone}#dns',
  },
  { name: 'Infomaniak', servers: ['.infomaniak.ch'], url: 'https://manager.infomaniak.com/' },
  {
    name: 'DNSimple',
    servers: ['.dnsimple.com', '.dnsimple-edge.net'],
    url: 'https://dnsimple.com/dashboard',
  },
  { name: 'Akamai (Linode)', servers: ['.linode.com'], url: 'https://cloud.linode.com/domains' },
  { name: 'Netlify', servers: ['.nsone.net'], url: 'https://app.netlify.com/teams/' },
];

/** Where a zone's DNS is managed, from its name servers; `null` when they aren't known ones. */
export function dnsHostOf(nameServers: readonly string[], zone: string): MailDnsHost | null {
  const servers = nameServers.map((server) => `.${normalizeName(server)}`);
  const host = KNOWN_HOSTS.find((known) =>
    servers.some((server) => known.servers.some((suffix) => server.includes(suffix))),
  );
  if (!host) return null;
  return { name: host.name, url: host.url?.replaceAll('{zone}', encodeURIComponent(zone)) ?? null };
}
