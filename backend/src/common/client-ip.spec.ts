import { clientIpFromProxy } from './client-ip';

function run(headers: Record<string, string>, secret = 'shared-secret-for-tests-123456') {
  const req: any = { headers: { ...headers } };
  Object.defineProperty(req, 'ip', { value: '18.0.0.1', configurable: true, writable: true });
  let called = false;
  clientIpFromProxy(secret)(req, {} as any, () => { called = true; });
  return { req, called };
}

describe('clientIpFromProxy', () => {
  it('uses the visitor address sent by the proxy with the right secret', () => {
    const { req, called } = run({ 'x-vnchain-client-ip': '203.0.113.9', 'x-vnchain-proxy-key': 'shared-secret-for-tests-123456' });
    expect(called).toBe(true);
    expect(req.ip).toBe('203.0.113.9');
    expect(req.headers['x-vnchain-proxy-key']).toBeUndefined();
    expect(req.headers['x-vnchain-client-ip']).toBeUndefined();
  });

  it('ignores the header without the right secret (cannot be spoofed)', () => {
    expect(run({ 'x-vnchain-client-ip': '203.0.113.9', 'x-vnchain-proxy-key': 'guess' }).req.ip).toBe('18.0.0.1');
    expect(run({ 'x-vnchain-client-ip': '203.0.113.9' }).req.ip).toBe('18.0.0.1');
  });

  it('ignores values that are not IP addresses', () => {
    expect(run({ 'x-vnchain-client-ip': 'evil, 1.2.3.4', 'x-vnchain-proxy-key': 'shared-secret-for-tests-123456' }).req.ip).toBe('18.0.0.1');
    expect(run({ 'x-vnchain-client-ip': '2001:db8::1', 'x-vnchain-proxy-key': 'shared-secret-for-tests-123456' }).req.ip).toBe('2001:db8::1');
  });
});
