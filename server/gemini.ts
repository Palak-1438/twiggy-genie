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
export const GEMINI_DEFAULT_MODEL = "gemini-2.5-flash";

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

  return ai.models.generateContent({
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
}
