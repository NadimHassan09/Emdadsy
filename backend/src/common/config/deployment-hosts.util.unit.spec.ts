import {
  allowedWebhookHosts,
  clientHostFromRequestHost,
  clientPortalOrigin,
  userAgentContact,
  validateWebhookUrl,
} from './deployment-hosts.util';

const PROD = { CORS_ORIGINS: 'https://admin.emdadsy.com,https://client.emdadsy.com' };
const STAGING = { CORS_ORIGINS: 'https://staging-admin.emdadsy.com,https://staging-client.emdadsy.com' };

describe('deployment-hosts.util', () => {
  describe('allowedWebhookHosts', () => {
    it('derives hosts from this environment CORS_ORIGINS', () => {
      expect(allowedWebhookHosts(PROD)).toEqual(['admin.emdadsy.com', 'client.emdadsy.com']);
      expect(allowedWebhookHosts(STAGING)).toEqual(['staging-admin.emdadsy.com', 'staging-client.emdadsy.com']);
    });

    it('ignores localhost, IPs and plain http origins', () => {
      expect(
        allowedWebhookHosts({
          CORS_ORIGINS: 'http://localhost:5173,https://127.0.0.1,https://187.124.19.162:8443,http://admin.example.com',
        }),
      ).toEqual([]);
    });

    it('WEBHOOK_ALLOWED_HOSTS overrides CORS_ORIGINS', () => {
      expect(allowedWebhookHosts({ ...PROD, WEBHOOK_ALLOWED_HOSTS: 'Hooks.Emdadsy.com, admin.emdadsy.com' })).toEqual([
        'hooks.emdadsy.com',
        'admin.emdadsy.com',
      ]);
    });
  });

  describe('validateWebhookUrl', () => {
    const path = '/api/shipping/webhooks/SILA_SY';

    it('accepts the production host in production and the staging host in staging', () => {
      expect(validateWebhookUrl(`https://admin.emdadsy.com${path}`, 'SILA_SY', allowedWebhookHosts(PROD))).toBeNull();
      expect(
        validateWebhookUrl(`https://staging-admin.emdadsy.com${path}`, 'SILA_SY', allowedWebhookHosts(STAGING)),
      ).toBeNull();
    });

    it('never lets one environment register the other environment URL', () => {
      expect(validateWebhookUrl(`https://staging-admin.emdadsy.com${path}`, 'SILA_SY', allowedWebhookHosts(PROD))).toMatch(
        /host must be one of/,
      );
      expect(validateWebhookUrl(`https://admin.emdadsy.com${path}`, 'SILA_SY', allowedWebhookHosts(STAGING))).toMatch(
        /host must be one of/,
      );
    });

    it('rejects invalid, non-https, wrong-path and unconfigured cases', () => {
      const hosts = allowedWebhookHosts(PROD);
      expect(validateWebhookUrl('not a url', 'SILA_SY', hosts)).toBe('Webhook URL is not valid.');
      expect(validateWebhookUrl(`http://admin.emdadsy.com${path}`, 'SILA_SY', hosts)).toBe('Webhook URL must use HTTPS.');
      expect(validateWebhookUrl('https://admin.emdadsy.com/api/shipping/webhooks/BABEL_EXPRESS', 'SILA_SY', hosts)).toBe(
        `Webhook path must be ${path}.`,
      );
      expect(validateWebhookUrl(`https://admin.emdadsy.com${path}`, 'SILA_SY', [])).toMatch(/No webhook host is configured/);
    });

    it('tolerates a trailing slash', () => {
      expect(validateWebhookUrl(`https://admin.emdadsy.com${path}/`, 'SILA_SY', allowedWebhookHosts(PROD))).toBeNull();
    });
  });

  describe('clientPortalOrigin', () => {
    it('uses CLIENT_PORTAL_ORIGIN first, then CLIENT_PORTAL_URL', () => {
      expect(clientPortalOrigin({ ...PROD, CLIENT_PORTAL_ORIGIN: 'https://client.emdadsy.com/' })).toBe(
        'https://client.emdadsy.com',
      );
      expect(clientPortalOrigin({ CLIENT_PORTAL_URL: 'https://portal.example.com' })).toBe('https://portal.example.com');
    });

    it('falls back to the client entry of this environment CORS_ORIGINS, never to another environment', () => {
      expect(clientPortalOrigin(PROD)).toBe('https://client.emdadsy.com');
      expect(clientPortalOrigin(STAGING)).toBe('https://staging-client.emdadsy.com');
      expect(clientPortalOrigin({})).toBeNull();
    });
  });

  describe('clientHostFromRequestHost', () => {
    it('maps api/admin hosts to the client host and keeps the environment prefix', () => {
      expect(clientHostFromRequestHost('admin.emdadsy.com')).toBe('client.emdadsy.com');
      expect(clientHostFromRequestHost('api.emdadsy.com')).toBe('client.emdadsy.com');
      expect(clientHostFromRequestHost('staging-api.emdadsy.com')).toBe('staging-client.emdadsy.com');
      expect(clientHostFromRequestHost('staging-admin.emdadsy.com')).toBe('staging-client.emdadsy.com');
      expect(clientHostFromRequestHost('client.emdadsy.com')).toBe('client.emdadsy.com');
    });
  });

  it('userAgentContact uses this environment host', () => {
    expect(userAgentContact(PROD)).toBe('admin.emdadsy.com');
    expect(userAgentContact(STAGING)).toBe('staging-admin.emdadsy.com');
    expect(userAgentContact({})).toBe('emdadsy.com');
  });
});
