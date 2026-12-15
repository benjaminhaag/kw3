import { register } from "../users.ts";
import type { RequestHandler } from "express";
import { authenticate, isIdentityProviderUnavailable } from "../auth.ts";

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
    } catch (error) {
        if (isIdentityProviderUnavailable(error)) {
            res.sendStatus(503);
            return;
        }
        res.set(
            "WWW-Authenticate",
            'Bearer error="invalid_token"'
        );
        res.sendStatus(401);
        return;
    }

    if (res.locals.user.profile) {
        try {
            await register(res.locals.user.profile);
        } catch {
            res.status(503).json({ code: "USER_REGISTRATION_UNAVAILABLE" });
            return;
        }
    }
    next();
};