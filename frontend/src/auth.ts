import Keycloak from "keycloak-js";
import { config } from "./config";

export const keycloak = new Keycloak({
  url: config.OIDC_URL,
  realm: config.OIDC_REALM,
  clientId: config.OIDC_CLIENT_ID,
});

const TOKEN_REFRESH_FACTOR = 0.75;
const RETRY_INITIAL_DELAY = 1_000;
const RETRY_MAX_DELAY = 30_000;

let refreshFailures = 0;

let authTransitionInProgress = false;

let refreshTimer: number | undefined;

async function refreshToken(): Promise<void> {
  if (authTransitionInProgress) {
    return;
  }

  if (!keycloak.authenticated || keycloak.isTokenExpired()) {
    requireReauthentication();
    return;
  }

  try {
    await keycloak.updateToken(-1);

    console.info("[Auth] Access token refreshed");
  } catch {
    if (authTransitionInProgress) {
      return;
    }

    if (!keycloak.authenticated || keycloak.isTokenExpired()) {
      requireReauthentication();
      return;
    }

    const delay = Math.min(
      RETRY_INITIAL_DELAY * 2 ** refreshFailures,
      RETRY_MAX_DELAY
    );

    refreshFailures++;

    console.warn("[Auth] Token refresh failed. Retrying", {
      attempt: refreshFailures,
      delay,
    });

    window.clearTimeout(refreshTimer);

    refreshTimer = window.setTimeout(refreshToken, delay);
  }
}

function scheduleTokenRefresh(): void {
  window.clearTimeout(refreshTimer);

  const iat = keycloak.tokenParsed?.iat;
  const exp = keycloak.tokenParsed?.exp;

  if (iat === undefined || exp === undefined || exp <= iat) {
    throw new Error("Invalid token lifetime");
  }

  const validity = exp - iat;
  const refreshAt = iat + validity * TOKEN_REFRESH_FACTOR;
  const tiemSkew = keycloak.timeSkew ?? 0;

  const delay = Math.max(
    0,
    (refreshAt + tiemSkew) * 1000 - Date.now()
  );

  refreshTimer = window.setTimeout(refreshToken, delay);

  console.info("[Auth] Next token refresh scheduled", {
    delay,
    refreshAt: new Date((refreshAt + tiemSkew) * 1000)
  });

}

export async function initAuth(): Promise<boolean> {
  const authenticated = await keycloak.init({
    onLoad: "login-required",
    pkceMethod: "S256",
  });

  if (authenticated) {
    scheduleTokenRefresh();
  }

  return authenticated;
}

export const authEvents = new EventTarget();

keycloak.onAuthRefreshSuccess = () => {
    if (authTransitionInProgress) {
    return;
  }

  refreshFailures = 0;

  scheduleTokenRefresh();
  authEvents.dispatchEvent(new Event("tokenRefreshed"));
};

keycloak.onTokenExpired = () => {
  requireReauthentication();
};

keycloak.onAuthLogout = () => {
  requireReauthentication();
};

function stopAuthenticatedSession(): boolean {
  if (authTransitionInProgress) {
    return false;
  }

  authTransitionInProgress = true;

  window.clearTimeout(refreshTimer);
  refreshTimer = undefined;

  authEvents.dispatchEvent(new Event("authenticationLost"));

  return true;
}

function requireReauthentication(): void {
  if (!stopAuthenticatedSession()) {
    return;
  }

  void keycloak.login().catch(() => {
    console.error("[Auth] Login redirect failed");
  });
}

export async function logout(): Promise<void> {
  console.info("[Auth] Logout requested", {
    authTransitionInProgress
  });
  
  if (!stopAuthenticatedSession()) {
    return;
  }

  try {
    await keycloak.logout({
      redirectUri: window.location.origin,
    });
  } catch {
    console.error("[Auth] Logout failed");
  }
}