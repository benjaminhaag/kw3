import type { Profile } from "./users.ts";
import { createRemoteJWKSet, customFetch, errors, jwtVerify } from "jose";
import { config } from "./config.ts";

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
    profile?: Profile;
}

export async function authenticate(
    accessToken: string
): Promise<AuthenticatedUser> {
    const { payload } = await jwtVerify(accessToken, JWKS, {
        issuer: ISSUER,
        audience: AUDIENCE,
        requiredClaims: ["sub", "exp"]
    });

    if (
        typeof payload.sub !== "string" || !payload.sub.trim()
    ) {
        throw new Error("Missing user identity");
    }

    const name = (value: unknown) => typeof value === "string" && value.trim() &&
        value.isWellFormed() && !value.includes("\0") ? value.trim() : null;
    const human = typeof payload.azp === "string" && config.HUMAN_CLIENTS.has(payload.azp);
    return {
        id: payload.sub,
        profile: human ? { issuer: ISSUER, subject: payload.sub,
            username: name(payload.preferred_username), displayName: name(payload.name) } : undefined
    };
}
