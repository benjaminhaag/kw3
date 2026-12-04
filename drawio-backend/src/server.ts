import { randomUUID } from "node:crypto";
import { WebSocketServer, WebSocket } from "ws";

const rooms = new Map<string, Map<string, WebSocket>>();
const relayClients = new Set<WebSocket>();

const wss = new WebSocketServer({
    host: "0.0.0.0",
    port: 3000
});

function handleRealtimeConnection(
    ws: WebSocket,
    roomId: string
) {
    const clientId = randomUUID();

    let room = rooms.get(roomId);

    if (!room) {
        room = new Map<string, WebSocket>();
        rooms.set(roomId, room);
    }

    const peers = room;

    function broadcast(message: object) {
        const data = JSON.stringify(message);

        for (const [id, client] of peers) {
            if (
                id !== clientId &&
                client.readyState === WebSocket.OPEN
            ) {
                client.send(data);
            }
        }
    }

    // Initialer Handshake
    ws.send(JSON.stringify({
        action: "clientsList",
        msg: {
            cId: clientId,
            list: [...peers.keys()]
        }
    }));

    peers.set(clientId, ws);

    // Andere Teilnehmer informieren
    broadcast({
        action: "newClient",
        msg: clientId
    });

    console.log("RT joined:", roomId, clientId);

    // Native Collaboration-Nachrichten
    ws.on("message", (data) => {
        try {
            const message = JSON.parse(data.toString());

            console.log("RT message:", clientId, message);

            if (message.action === "message") {
                broadcast({
                    action: "message",
                    from: clientId,
                    msg: message.msg
                });
            }
        } catch (error) {
            console.error("RT message error:", error);
        }
    });

    // Teilnehmer entfernen
    ws.on("close", (code, reason) => {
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

function handleRelayConnection(ws: WebSocket) {
    relayClients.add(ws);

    console.log("Relay client connected");

    ws.on("message", (data, isBinary) => {
        console.log("Relay message:", data.toString());

        for (const client of relayClients) {
            if (
                client !== ws &&
                client.readyState === WebSocket.OPEN
            ) {
                client.send(data, { binary: isBinary });
            }
        }
    });

    ws.on("close", (code, reason) => {
        relayClients.delete(ws);

        console.log(
            "Relay disconnected:",
            code,
            reason.toString()
        );
    });
}

wss.on("listening", () => {
    console.log("WebSocket server listening on port 3000");
});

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

        case "/": {
            handleRelayConnection(ws);
            break;
        }

        default: {
            ws.close(1008, "Unknown endpoint");
        }
    }
});

console.log(
    "Connection listeners:",
    wss.listenerCount("connection")
);