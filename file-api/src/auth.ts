import { createRemoteJWKSet, jwtVerify } from "jose";

const ISSUER = "http://localhost:8081/realms/kw3";
const AUDIENCE = "kw3-file-api";

const JWKS = createRemoteJWKSet(
    new URL(
        "http://keycloak:8080/realms/kw3/protocol/openid-connect/certs"
    )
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