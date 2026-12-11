import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema.ts";
import { config } from "../config.ts";

export const pool = new Pool({
    connectionString: config.DATABASE_URL
});

export const db = drizzle(pool, { schema });