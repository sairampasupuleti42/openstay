export type ConnectionState = 'online' | 'offline' | 'reconnected';

export interface ConnectivityBanner {
  readonly tone: 'offline' | 'reconnected';
  readonly icon: 'wifi_off' | 'wifi';
  readonly badgeLabel: string;
  readonly title: string;
  readonly detail: string;
  readonly dismissible: boolean;
}

export interface UpdateBanner {
  readonly tone: 'update' | 'reload-required';
  readonly icon: 'system_update' | 'refresh';
  readonly title: string;
  readonly detail: string;
  readonly actionLabel: string;
}

export function deriveConnectionState(
  isOnline: boolean,
  wasEverOffline: boolean,
): ConnectionState {
  if (!isOnline) {
    return 'offline';
  }
  return wasEverOffline ? 'reconnected' : 'online';
}

export function getConnectivityBanner(
  state: ConnectionState,
  reconnectedDismissed: boolean,
  hasServiceWorker = false,
): ConnectivityBanner | null {
  if (state === 'offline') {
    return {
      tone: 'offline',
      icon: 'wifi_off',
      badgeLabel: hasServiceWorker ? 'Offline · PWA cache active' : 'Offline',
      title: 'You are offline',
      detail:
        'Cached pages and navigation remain available. Live messaging, search, and Openstay Guide replies will resume once your connection returns.',
      dismissible: false,
    };
  }

  if (state === 'reconnected' && !reconnectedDismissed) {
    return {
      tone: 'reconnected',
      icon: 'wifi',
      badgeLabel: 'Online',
      title: 'Back online',
      detail: 'Connection restored. Live updates and Openstay Guide are available again.',
      dismissible: true,
    };
  }

  return null;
}

export function getUpdateBanner(
  updateAvailable: boolean,
  updateUnrecoverable: boolean,
): UpdateBanner | null {
  if (updateUnrecoverable) {
    return {
      tone: 'reload-required',
      icon: 'refresh',
      title: 'Reload needed to stay in sync',
      detail: 'A cached app file changed unexpectedly. Reload Openstay to recover cleanly.',
      actionLabel: 'Reload now',
    };
  }

  if (updateAvailable) {
    return {
      tone: 'update',
      icon: 'system_update',
      title: 'A newer version of Openstay is ready',
      detail: 'Reload when convenient to switch to the latest cached release.',
      actionLabel: 'Update & reload',
    };
  }

  return null;
}

export function shouldCheckForSwUpdate(
  isBrowser: boolean,
  isSwEnabled: boolean,
  isOnline: boolean,
): boolean {
  return isBrowser && isSwEnabled && isOnline;
}

export function getOfflineActionNotice(actionLabel: string): string {
  return `You appear to be offline. ${actionLabel} needs an active connection, while cached pages remain available.`;
}
