import { isIPv4, isIPv6 } from 'node:net';

/**
 * What a limit counts as one connection. An IPv6 customer is given at least a /64, so counting single addresses there
 * would hand every visitor billions of fresh starts. IPv4 addresses stand for themselves.
 */
export function networkOf(ip: string): string {
  const plain = ip.split('%')[0]!.toLowerCase();
  const mapped = plain.match(/^(?:0*:)*:?ffff:(\d+\.\d+\.\d+\.\d+)$/)?.[1];
  if (mapped && isIPv4(mapped)) return mapped;
  if (!isIPv6(plain)) return plain;
  const [head = '', tail] = plain.split('::');
  const left = head ? head.split(':') : [], right = tail ? tail.split(':') : [];
  const groups = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return `${groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(':')}::/64`;
}
