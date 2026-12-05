const localSsrHosts = ['localhost', '127.0.0.1'];

export function getAllowedSsrHosts(
  configuredHosts: string | undefined = process.env['NG_ALLOWED_HOSTS'],
): string[] {
  if (!configuredHosts?.trim()) {
    return [...localSsrHosts];
  }

  const hosts = [...new Set(configuredHosts.split(',').map((host) => host.trim()).filter(Boolean))];
  if (hosts.length === 0 || hosts.some((host) => host.includes('*'))) {
    throw new Error('NG_ALLOWED_HOSTS must contain explicit hostnames; wildcards are not allowed.');
  }

  return hosts;
}
