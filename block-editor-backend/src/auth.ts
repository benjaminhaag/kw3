import { createRemoteJWKSet, customFetch, errors, jwtVerify } from 'jose';
import { config } from './config.ts';

const ISSUER = config.OIDC_ISSUER;
const AUDIENCE = config.OIDC_AUDIENCE;

export class IdentityProviderUnavailable extends Error {}

export function isIdentityProviderUnavailable(error: unknown): boolean {
    return error instanceof IdentityProviderUnavailable || error instanceof errors.JWKSTimeout;
}

const JWKS = createRemoteJWKSet(
    new URL(config.OIDC_JWKS_URL),
    {
        async [customFetch](url, options) {
            const response = await fetch(url, options).catch(error => {
                if (error instanceof TypeError) throw new IdentityProviderUnavailable();
                throw error;
            });
            if (response.status >= 500 || response.status === 429) {
                await response.body?.cancel();
                throw new IdentityProviderUnavailable();
            }
            return response;
        }
    }
);

export interface AuthenticatedUser {
    id: string;
    sessionId: string;
    username: string;
    displayName: string;
    expiresAt: number;
}

export async function authenticate(
    accessToken: string
): Promise<AuthenticatedUser> {
    const { payload } = await jwtVerify(accessToken, JWKS, {
        issuer: ISSUER,
        audience: AUDIENCE,
        requiredClaims: ['sub', 'sid', 'exp'],
    });

    if (
        typeof payload.sub !== 'string' ||
        !payload.sub.trim()
    ) {
        throw new Error('Missing user identity');
    }

    if (
        typeof payload.sid !== 'string' ||
        !payload.sid.trim()
    ) {
        throw new Error('Missing session identity');
    }

    if (
        typeof payload.exp !== 'number' ||
        !Number.isFinite(payload.exp)
    ) {
        throw new Error('Invalid token expiration');
    }

    const username =
        typeof payload.preferred_username === 'string' &&
        payload.preferred_username.trim()
            ? payload.preferred_username
            : payload.sub;

    const displayName =
        typeof payload.name === 'string' &&
        payload.name.trim()
            ? payload.name
            : username;

    return {
        id: payload.sub,
        sessionId: payload.sid,
        username,
        displayName,
        expiresAt: payload.exp,
    };
}