import { createRemoteJWKSet, jwtVerify } from "jose";
import { config } from "./config.ts";

const ISSUER = config.OIDC_ISSUER;
const AUDIENCE = config.OIDC_AUDIENCE;

const JWKS = createRemoteJWKSet(
    new URL(config.OIDC_JWKS_URL)
);

export interface AuthenticatedUser {
    id: string;
    username: string;
    displayName: string;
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

    const username =
        typeof payload.preferred_username === "string" &&
        payload.preferred_username.trim()
            ? payload.preferred_username
            : payload.sub;

    const displayName =
        typeof payload.name === "string" &&
        payload.name.trim()
            ? payload.name
            : username;

    return {
        id: payload.sub,
        username,
        displayName
    };
}