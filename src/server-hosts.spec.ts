import { describe, expect, it } from 'vitest';
import { getAllowedSsrHosts } from './server-hosts';

describe('getAllowedSsrHosts', () => {
  it('defaults to loopback hosts for local development', () => {
    expect(getAllowedSsrHosts(undefined)).toEqual(['localhost', '127.0.0.1']);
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
