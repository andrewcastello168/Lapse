import { generateKeyPairSync } from 'node:crypto';
import { integrationConfig } from '../src/integrations/config.js';

describe('integration issuer configuration', () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const key = Buffer.from(
    privateKey.export({ type: 'pkcs8', format: 'pem' }),
  ).toString('base64');
  const hosted = {
    VERCEL: '1',
    VERCEL_ENV: 'production',
    VERCEL_PROJECT_PRODUCTION_URL: 'lapse.example.test',
    VERCEL_URL: 'lapse-deployment.vercel.app',
  };
  const env = { ...hosted, LAPSE_INTEGRATION_PRIVATE_KEY: key };

  it('uses the project production domain across deployments', () => {
    expect(integrationConfig(env)?.issuer).toBe('https://lapse.example.test');
    const next = { ...env, VERCEL_URL: 'lapse-next.vercel.app' };
    expect(integrationConfig(next)?.issuer).toBe('https://lapse.example.test');
  });

  it('keeps previews separate and prefers their branch domain', () => {
    const preview = { ...env, VERCEL_ENV: 'preview' };
    expect(integrationConfig(preview)?.issuer).toBe(
      'https://lapse-deployment.vercel.app',
    );
    const branch = { ...preview, VERCEL_BRANCH_URL: 'lapse-branch.vercel.app' };
    expect(integrationConfig(branch)?.issuer).toBe(
      'https://lapse-branch.vercel.app',
    );
  });

  it('honors an explicit origin', () => {
    expect(
      integrationConfig({
        ...env,
        LAPSE_INTEGRATION_ISSUER: 'https://api.lapse.example.test',
      })?.issuer,
    ).toBe('https://api.lapse.example.test');
  });

  it('keeps OAuth disabled without a configured key or explicit issuer', () => {
    expect(integrationConfig(hosted)).toBeNull();
  });

  it('rejects missing or malformed automatic domains and local fallback', () => {
    const error = 'Invalid Lapse integration HTTPS issuer';
    for (const overrides of [
      { VERCEL_PROJECT_PRODUCTION_URL: '' },
      { VERCEL_PROJECT_PRODUCTION_URL: 'lapse.example.test/path' },
      { VERCEL_ENV: 'development' },
      { VERCEL: '' },
    ]) {
      expect(() => integrationConfig({ ...env, ...overrides })).toThrow(error);
    }
  });
});
