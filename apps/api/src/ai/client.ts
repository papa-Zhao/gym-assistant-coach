import { GoogleGenAI } from "@google/genai";
import { AI_CLIENT_TIMEOUT_MS } from "./config";

export type AiClient = Pick<GoogleGenAI, "models">;

/** One attempt, no SDK retries, so the api answers before the bot's 30 s timeout. */
export function createAiClient(apiKey: string): AiClient {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: AI_CLIENT_TIMEOUT_MS,
      retryOptions: { attempts: 1 },
    },
  });
}
