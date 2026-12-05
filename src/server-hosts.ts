const localSsrHosts = ['localhost', '127.0.0.1'];

export function getAllowedSsrHosts(
  configuredHosts?: string,
  env: Record<string, string | undefined> = process.env,
): string[] {
  const rawHosts = configuredHosts ?? env['NG_ALLOWED_HOSTS'];
  if (!rawHosts?.trim()) {
    const hosts = [...localSsrHosts];
    const codespaceHost = getCodespaceForwardedHost(env);
    if (codespaceHost) {
      hosts.push(codespaceHost);
    }
    return hosts;
  }

  const hosts = [...new Set(rawHosts.split(',').map((host) => host.trim()).filter(Boolean))];
  if (hosts.length === 0 || hosts.some((host) => host.includes('*'))) {
    throw new Error('NG_ALLOWED_HOSTS must contain explicit hostnames; wildcards are not allowed.');
  }

  return hosts;
}

function getCodespaceForwardedHost(
  env: Record<string, string | undefined>,
): string | null {
  if (env['CODESPACES'] !== 'true') return null;
  const codespaceName = env['CODESPACE_NAME']?.trim();
  const forwardingDomain = env['GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN']?.trim();
  const port = (env['PORT']?.trim() || '3000').replace(/[^0-9]/g, '');
  if (!codespaceName || !forwardingDomain || !port) return null;
  if (codespaceName.includes('*') || forwardingDomain.includes('*')) return null;
  return `${codespaceName}-${port}.${forwardingDomain}`;
}
