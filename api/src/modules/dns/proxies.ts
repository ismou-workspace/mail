/** Cloudflare's addresses (https://www.cloudflare.com/ips-v4): its proxy carries no mail. */
const CLOUDFLARE_IPV4 = [
  '173.245.48.0/20',
  '103.21.244.0/22',
  '103.22.200.0/22',
  '103.31.4.0/22',
  '141.101.64.0/18',
  '108.162.192.0/18',
  '190.93.240.0/20',
  '188.114.96.0/20',
  '197.234.240.0/22',
  '198.41.128.0/17',
  '162.158.0.0/15',
  '104.16.0.0/13',
  '104.24.0.0/14',
  '172.64.0.0/13',
  '131.0.72.0/22',
];

const toNumber = (address: string) =>
  address.split('.').reduce((value, part) => value * 256 + Number(part), 0);

function inRange(address: string, range: string): boolean {
  const [base = '', bits = '32'] = range.split('/');
  const size = 2 ** (32 - Number(bits));
  const start = Math.floor(toNumber(base) / size) * size;
  const value = toNumber(address);
  return value >= start && value < start + size;
}

/** The proxy an IPv4 address belongs to, which takes web traffic but no mail; `null`: none known. */
export function proxyOf(address: string): string | null {
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(address)) return null;
  return CLOUDFLARE_IPV4.some((range) => inRange(address, range)) ? 'Cloudflare' : null;
}
