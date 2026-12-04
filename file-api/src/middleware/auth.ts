import type { RequestHandler } from "express";
import { authenticate } from "../auth.ts";

export const requireAuth: RequestHandler = async (req, res, next) => {
    const authorization = req.get("Authorization");
    const match = authorization?.match(/^Bearer (\S+)$/i);

    if (!match) {
        res.set("WWW-Authenticate", "Bearer");
        res.sendStatus(401);
        return;
    }

    try {
        res.locals.user = await authenticate(match[1]);
    } catch {
        res.set(
            "WWW-Authenticate",
            'Bearer error="invalid_token"'
        );
        res.sendStatus(401);
        return;
    }

    next();
};