import dotenv from "dotenv";
import path from "path";
import { z } from "zod";

const isTest = process.env.NODE_ENV === "test";

// Load .env from the backend root (one level above src/) outside test runs
if (!isTest) {
  dotenv.config({ path: path.resolve(__dirname, "../../.env") });
}

const envSchema = z.object({
  SUPABASE_URL: z.string().url(),
  SUPABASE_PUBLISHABLE_KEY: z.string().min(1),
  SUPABASE_SECRET_KEY: z.string().min(1),
  APP_ORIGIN: z.string().url().default("http://localhost:3000"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DEEPSEEK_API_KEY: z.preprocess(
    (val) => (typeof val === "string" && val.trim() === "" ? undefined : val),
    z.string().min(1).optional()
  ),
});

export type Env = z.infer<typeof envSchema>;

const rawEnv = isTest
  ? {
      SUPABASE_URL: process.env.SUPABASE_URL ?? "http://localhost:54321",
      SUPABASE_PUBLISHABLE_KEY:
        process.env.SUPABASE_PUBLISHABLE_KEY ?? "sb_publishable_test",
      SUPABASE_SECRET_KEY: process.env.SUPABASE_SECRET_KEY ?? "sb_secret_test",
      APP_ORIGIN: process.env.APP_ORIGIN,
      PORT: process.env.PORT,
      NODE_ENV: process.env.NODE_ENV,
      DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY,
    }
  : process.env;

export const ENV: Env = envSchema.parse(rawEnv);
