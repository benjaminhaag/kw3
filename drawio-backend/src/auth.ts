import { createRemoteJWKSet, jwtVerify } from "jose";

const ISSUER = "http://localhost:8081/realms/kw3";
const AUDIENCE = "kw3-drawio-backend";

const JWKS = createRemoteJWKSet(
    new URL(
        "http://keycloak:8080/realms/kw3/protocol/openid-connect/certs"
    )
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
        requiredClaims: ["sub", "sid", "exp"]
    });

    if (
        typeof payload.sub !== "string" || !payload.sub.trim()
    ) {
        throw new Error("Missing user identity");
    }

    if (
        typeof payload.sid !== "string" || !payload.sid.trim()
    ) {
        throw new Error("Missing session identity");
    }

    if (
        typeof payload.exp !== "number" ||
        !Number.isFinite(payload.exp)
    ) {
        throw new Error("Invalid token expiration");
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
        sessionId: payload.sid,
        username,
        displayName,
        expiresAt: payload.exp
    };
}