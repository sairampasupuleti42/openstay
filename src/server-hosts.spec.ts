import { describe, expect, it } from 'vitest';
import { getAllowedSsrHosts } from './server-hosts';

describe('getAllowedSsrHosts', () => {
  it('defaults to loopback hosts for local development', () => {
    expect(getAllowedSsrHosts(undefined, {})).toEqual(['localhost', '127.0.0.1']);
  });

  it('adds the explicit GitHub Codespaces forwarded host when running in Codespaces', () => {
    expect(
      getAllowedSsrHosts(undefined, {
        CODESPACES: 'true',
        CODESPACE_NAME: 'openstay-space',
        GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN: 'app.github.dev',
        PORT: '3000',
      }),
    ).toEqual([
      'localhost',
      '127.0.0.1',
      'openstay-space-3000.app.github.dev',
    ]);
  });

  it('reads explicit NG_ALLOWED_HOSTS from env when no argument is provided', () => {
    expect(
      getAllowedSsrHosts(undefined, { NG_ALLOWED_HOSTS: 'ais-dev.example, localhost' }),
    ).toEqual(['ais-dev.example', 'localhost']);
  });

  it('trims and deduplicates explicitly configured hosts', () => {
    expect(getAllowedSsrHosts(
      ' preview-42.openstay.example,localhost,openstay.example,preview-42.openstay.example ',
    )).toEqual([
      'preview-42.openstay.example',
      'localhost',
      'openstay.example',
    ]);
  });

  it('rejects wildcard host configuration', () => {
    expect(() => getAllowedSsrHosts('app.example.test,*')).toThrow(
      'NG_ALLOWED_HOSTS must contain explicit hostnames',
    );
  });
});
