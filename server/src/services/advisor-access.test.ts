import { afterEach, describe, expect, it, vi } from 'vitest';
import { canUseAdvisor } from './advisor-access';

describe('who may use the Advisor', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('answers only the named accounts, whatever the case or spacing', () => {
    vi.stubEnv('ADVISOR_EMAILS', ' Owner@Example.com , second@example.com');
    expect(canUseAdvisor('owner@example.com')).toBe(true);
    expect(canUseAdvisor('SECOND@example.com')).toBe(true);
    expect(canUseAdvisor('stranger@example.com')).toBe(false);
    expect(canUseAdvisor(undefined)).toBe(false);
  });

  it('answers nobody in production when no account is named', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('ADVISOR_EMAILS', '');
    expect(canUseAdvisor('owner@example.com')).toBe(false);
  });

  it('answers everybody in development when no account is named', () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('ADVISOR_EMAILS', '');
    expect(canUseAdvisor('anyone@example.com')).toBe(true);
  });
});
