import {
  GoogleGenAI,
  type Content,
  type ContentUnion,
  type FunctionDeclaration,
  type GenerateContentResponse,
  type Tool,
} from "@google/genai";

/**
 * Default Gemini model configured for Twiggy Genie.
 * Supports multi-turn chat, structured outputs, and function/tool calling.
 */
export const GEMINI_DEFAULT_MODEL = "gemini-3.5-flash-lite";

export class GeminiConfigError extends Error {
  status: number;
  code: string;

  constructor(message: string) {
    super(message);
    this.name = "GeminiConfigError";
    this.status = 503;
    this.code = "GEMINI_NOT_CONFIGURED";
  }
}

export class GeminiRateLimitError extends Error {
  status: number;
  code: string;

  constructor(message: string) {
    super(message);
    this.name = "GeminiRateLimitError";
    this.status = 429;
    this.code = "GEMINI_RATE_LIMITED";
  }
}

export function getGeminiApiKey(): string | undefined {
  const key =
    process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim();
  return key || undefined;
}

export function isGeminiConfigured(): boolean {
  return Boolean(getGeminiApiKey());
}

export function getGeminiModel(): string {
  return process.env.GEMINI_MODEL?.trim() || GEMINI_DEFAULT_MODEL;
}

export function createGeminiClient(): GoogleGenAI {
  if (typeof window !== "undefined") {
    throw new Error("server/gemini.ts must only be used on the server.");
  }
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new GeminiConfigError(
      "GEMINI_API_KEY is not configured. Add GEMINI_API_KEY to .env or .env.local and restart."
    );
  }
  return new GoogleGenAI({ vertexai: false, apiKey });
}

export interface GenerateWithGeminiOptions {
  contents: Content[] | string;
  systemInstruction?: ContentUnion;
  functionDeclarations?: FunctionDeclaration[];
  model?: string;
  temperature?: number;
  maxRetries?: number;
}

function isRateLimitError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /\b429\b|RESOURCE_EXHAUSTED|quota|rate limit/i.test(msg);
}

function isTransientError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return isRateLimitError(err) || /\b503\b|UNAVAILABLE|overloaded/i.test(msg);
}

export async function generateWithGemini(
  options: GenerateWithGeminiOptions
): Promise<GenerateContentResponse> {
  const ai = createGeminiClient();
  const model = options.model?.trim() || getGeminiModel();
  const tools: Tool[] | undefined =
    options.functionDeclarations && options.functionDeclarations.length > 0
      ? [{ functionDeclarations: options.functionDeclarations }]
      : undefined;

  const maxRetries = options.maxRetries ?? 2;
  const delaysMs = [2500, 6000];

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await ai.models.generateContent({
        model,
        contents: options.contents,
        config: {
          ...(options.systemInstruction !== undefined
            ? { systemInstruction: options.systemInstruction }
            : {}),
          ...(tools ? { tools } : {}),
          temperature: options.temperature ?? 0.2,
        },
      });
    } catch (err) {
      if (attempt < maxRetries && isTransientError(err)) {
        const waitMs = delaysMs[attempt] ?? 6000;
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }
      if (isRateLimitError(err)) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new GeminiRateLimitError(
          `Gemini API rate limit or quota exceeded: ${msg}`
        );
      }
      throw err;
    }
  }

  throw new Error("Unreachable Gemini retry state");
}
