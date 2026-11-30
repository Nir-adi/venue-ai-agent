import Anthropic from "@anthropic-ai/sdk";
import * as readline from "node:readline/promises";
import { respond } from "./core.ts";

const history: Anthropic.MessageParam[] = [];
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
console.log('Venue agent ready. Type "exit" to quit.\n');

while (true) {
  const userInput = await rl.question("You: ");
  if (userInput.trim().toLowerCase() === "exit") break;
  if (!userInput.trim()) continue;

  const t = await respond(history, userInput);
  console.log("[rag] found:", t.sources.join(", "));
  for (const c of t.toolCalls) {
    console.log(`[tool] ${c.name}`, JSON.stringify(c.input), "->", JSON.stringify(c.output));
  }
  if (t.guardrail !== "none") console.log(`[guardrail] ${t.guardrail}`);
  console.log(`\nAgent: ${t.reply}\n`);
}

rl.close();