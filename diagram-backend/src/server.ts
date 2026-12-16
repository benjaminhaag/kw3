import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { WebSocketServer, WebSocket } from "ws";
import { authenticate, type AuthenticatedUser } from "./auth.ts";
import { config } from "./config.ts";
import { createHealthReporter, httpStatusFor, jwksProbe, readBuildInfo } from "./health.ts";

interface RealtimeClient {
    ws: WebSocket;
    user: AuthenticatedUser;
}

const PORT = 3000;

const rooms = new Map<string, Map<string, RealtimeClient>>();

const healthReporter = createHealthReporter({
    buildInfo: readBuildInfo("diagram-backend"),
    checks: [{ name: "oidc", required: true, probe: jwksProbe(config.OIDC_JWKS_URL) }],
});

async function healthDetails(authorization: string | undefined): Promise<[number, string]> {
    const token = authorization?.match(/^Bearer (\S+)$/i)?.[1];
    if (!token) return [401, ""];
    try {
        await authenticate(token);
    } catch {
        return [401, ""];
    }
    const details = await healthReporter.details();
    return [httpStatusFor(details.status), JSON.stringify(details)];
}

const server = createServer((request, response) => {
    if (request.method === "GET" && request.url === "/health") {
        // Minimal: the realtime server accepts requests. Public, no details.
        response.writeHead(200, {
            "Content-Type": "application/json",
            "Cache-Control": "no-store"
        }).end(JSON.stringify({ status: "healthy" }));

        return;
    }

    if (request.method === "GET" && request.url === "/health/details") {
        void healthDetails(request.headers.authorization).then(([status, body]) => {
            response.writeHead(status, {
                "Cache-Control": "no-store",
                ...(body ? { "Content-Type": "application/json" } : {}),
                ...(status === 401 ? { "WWW-Authenticate": "Bearer" } : {})
            }).end(body);
        }, () => {
            response.writeHead(500, { "Cache-Control": "no-store" }).end();
        });
        return;
    }

    response.writeHead(404).end();
});

const wss = new WebSocketServer({
    server
});

function handleRealtimeConnection(
    ws: WebSocket,
    roomId: string
) {
    const clientId = randomUUID();

    let user: AuthenticatedUser | null = null;
    let peers: Map<string, RealtimeClient> | null = null;
    let authenticating = false;

    function isTokenExpired(user: AuthenticatedUser): boolean {
        return Date.now() >= user.expiresAt * 1000;
    }

    function broadcast(message: object) {
        if (!peers) {
            return;
        }

        const data = JSON.stringify(message);

        for (const [id, client] of peers) {
            if (
                id === clientId ||
                client.ws.readyState !== WebSocket.OPEN
            ) {
                continue;
            }

            if (isTokenExpired(client.user)) {
                client.ws.close(1008, "Access token expired");
                continue;
            }

            client.ws.send(data);
        }
    }

    function joinRoom() {

        if (!user) {
            throw new Error("Missing authenticated user");
        }

        let room = rooms.get(roomId);

        if (!room) {
            room = new Map<string, RealtimeClient>();
            rooms.set(roomId, room);
        }

        peers = room;

        ws.send(JSON.stringify({
            action: "clientsList",
            msg: {
                cId: clientId,
                list: [...peers.keys()]
            }
        }));

        peers.set(clientId, {ws, user});

        broadcast({
            action: "newClient",
            msg: clientId
        });

        console.log("RT joined:", roomId, clientId, user.id);
    }

    ws.on("message", async (data) => {
        try {

            if (ws.readyState !== WebSocket.OPEN) { return; }

            if (user && isTokenExpired(user)) {
                ws.close(1008, "Access token expired");
                return;
            }

            const message = JSON.parse(data.toString());

            if (message.action === "authenticate") {
                if (authenticating) {
                    return;
                }

                authenticating = true;

                try {
                    const accessToken = message.msg?.accessToken;

                    if (typeof accessToken !== "string") {
                        throw new Error("Missing access token");
                    }

                    const authenticatedUser =
                        await authenticate(accessToken);

                    if (ws.readyState !== WebSocket.OPEN) {
                        return;
                    }

                    if (isTokenExpired(authenticatedUser)) {
                        ws.close(1008, "Access token expired");
                        return;
                    }

                    if (user) {
                        if (isTokenExpired(user)) {
                            ws.close(1008, "Access token expired");
                            return;
                        }

                        if (
                            user.id !== authenticatedUser.id ||
                            user.sessionId !== authenticatedUser.sessionId
                        ) {
                            ws.close(1008, "Identity mismatch");
                            return;
                        }
                    }

                    const isReauthentication = user !== null;
                    user = authenticatedUser;

                    if (isReauthentication) {
                        const client = peers?.get(clientId);

                        if (!client) {
                            throw new Error("Missing room membership");
                        }

                        client.user = user;
                    }

                    ws.send(JSON.stringify({
                        action: "authenticated",
                        msg: {
                            id: user.id,
                            username: user.username,
                            displayName: user.displayName
                        }
                    }));

                    if (isReauthentication) {
                        console.log("RT reauthenticated:", roomId, clientId, user.id);
                    } else {
                        joinRoom();
                    }
                } catch {
                    console.warn(
                        "RT authentication failed:",
                        clientId
                    );

                    ws.close(1008, "Authentication failed");
                } finally {
                    authenticating = false;
                }

                return;
            }

            if (!user || !peers) {
                return;
            }

            if (message.action === "message") {
                broadcast({
                    action: "message",
                    from: clientId,
                    msg: message.msg
                });
            }
        } catch (error) {
            console.error("RT message error:", clientId, error);
        }
    });

    ws.on("close", (code, reason) => {
        if (!peers) {
            return;
        }

        peers.delete(clientId);

        broadcast({
            action: "clientLeft",
            msg: clientId
        });

        if (peers.size === 0) {
            rooms.delete(roomId);
        }

        console.log(
            "RT left:",
            roomId,
            clientId,
            code,
            reason.toString()
        );
    });
}

wss.on("connection", (ws, request) => {
    console.log("Connection:", request.url);

    ws.on("error", console.error);

    const url = new URL(
        request.url ?? "/",
        "http://localhost"
    );

    switch (url.pathname) {
        case "/rt": {
            const roomId = url.searchParams.get("id");

            if (!roomId) {
                ws.close(1008, "Missing room ID");
                return;
            }

            handleRealtimeConnection(ws, roomId);
            break;
        }

        default: {
            ws.close(1008, "Unknown endpoint");
        }
    }
});

server.listen(PORT, "0.0.0.0", () => {
    console.log(`HTTP and WebSocket server listening on port ${PORT}`);
});

console.log(
    "Connection listeners:",
    wss.listenerCount("connection")
);