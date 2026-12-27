import { spawn } from "node:child_process";
import path from "node:path";

const PORT = process.env.VERIFY_PORT || "3011";
const BASE_URL = `http://127.0.0.1:${PORT}`;
const NEXT_BIN = path.resolve(process.cwd(), "node_modules/next/dist/bin/next");
const TSX_BIN = path.resolve(process.cwd(), "node_modules/tsx/dist/cli.mjs");

function runChild(scriptArgs: string[], env: Record<string, string>): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [TSX_BIN, ...scriptArgs], {
      stdio: "inherit",
      env: { ...process.env, ...env },
    });
    child.on("exit", (code) => resolve(code ?? 1));
  });
}

async function waitForHealth(timeoutMs = 30000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${BASE_URL}/api/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Server at ${BASE_URL} did not become healthy within ${timeoutMs}ms`);
}

async function main() {
  console.log(`Starting Next.js production server on ${BASE_URL}...`);
  const server = spawn(process.execPath, [NEXT_BIN, "start", "-p", PORT, "-H", "127.0.0.1"], {
    stdio: "pipe",
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
  });

  server.stderr?.on("data", (chunk) => {
    process.stderr.write(chunk);
  });

  try {
    await waitForHealth();
    console.log("Server healthy! Running integration test suite...\n");

    const testCode = await runChild(["scripts/test-suite.ts"], {
      TEST_BASE_URL: BASE_URL,
    });
    if (testCode !== 0) {
      throw new Error(`test-suite.ts exited with code ${testCode}`);
    }

    console.log("\nRunning 40-intent evaluation script...\n");
    const evalCode = await runChild(["scripts/eval.ts", "--limit=40"], {
      EVAL_BASE_URL: BASE_URL,
    });
    if (evalCode !== 0) {
      throw new Error(`eval.ts exited with code ${evalCode}`);
    }
  } finally {
    server.kill();
  }
}

main().catch((err) => {
  console.error("Verification failed:", err);
  process.exit(1);
});
