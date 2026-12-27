import fs from "node:fs";
import path from "node:path";
import { Type, type FunctionDeclaration } from "@google/genai";
import {
  GeminiConfigError,
  generateWithGemini,
  getGeminiModel,
  isGeminiConfigured,
} from "../server/gemini";

function loadLocalEnvFiles() {
  for (const filename of [".env", ".env.local"]) {
    const filePath = path.resolve(process.cwd(), filename);
    if (fs.existsSync(filePath)) {
      process.loadEnvFile(filePath);
    }
  }
}

async function main() {
  loadLocalEnvFiles();

  const model = getGeminiModel();
  console.log(`Gemini model configured: ${model}`);
  console.log(`GEMINI_API_KEY present: ${isGeminiConfigured()}`);

  if (!isGeminiConfigured()) {
    console.error(
      "\nERROR: GEMINI_API_KEY is not set in environment, .env, or .env.local.\n" +
        "Obtain an API key from Google AI Studio (https://aistudio.google.com/apikey) and add GEMINI_API_KEY=... to .env."
    );
    process.exitCode = 1;
    return;
  }

  // 1. Basic text message test
  const textRes = await generateWithGemini({
    contents: "Reply with a short confirmation: 'Twiggy Genie Gemini API is active.'",
  });
  const reply = textRes.text?.trim() || "";
  console.log("Gemini response:", reply);
  if (!reply) {
    throw new Error("Received empty text response from Gemini API.");
  }

  // 2. Function/tool-calling capability check
  const sampleTool: FunctionDeclaration = {
    name: "search_restaurants",
    description: "Search restaurants by city and cuisine.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        city: { type: Type.STRING, description: "City name" },
        cuisine: { type: Type.STRING, description: "Cuisine type" },
      },
      required: ["city"],
    },
  };

  const toolRes = await generateWithGemini({
    contents: "Find South Indian restaurants in Bengaluru.",
    functionDeclarations: [sampleTool],
  });
  console.log(
    "Function call test:",
    JSON.stringify(toolRes.functionCalls ?? [], null, 2)
  );
  console.log("PASS: Real Gemini API request succeeded.");
}

main().catch((err) => {
  if (err instanceof GeminiConfigError) {
    console.error("Config error:", err.message);
  } else {
    console.error(
      "Gemini test failed:",
      err instanceof Error ? err.message : String(err)
    );
  }
  process.exitCode = 1;
});
