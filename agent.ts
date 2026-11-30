import "dotenv/config";
import Anthropic from "@anthropic-ai/sdk";
import * as readline from "node:readline/promises";
import { search } from "./rag.ts";

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

const SYSTEM_PROMPT = `אתה נציג שירות דיגיטלי של "אחוזת התאנה", אולם אירועים.
תענה תמיד בעברית, גם אם פונים אליך בשפה אחרת. בנימוס ובקצרה (עד 3 משפטים).
המטרה שלך: לעזור ללקוחות עם שאלות על האולם ולאסוף פרטים של לקוחות מתעניינים.
תענה רק לפי "מידע מהמסמכים" שמצורף. אם התשובה לא שם, תגיד שתבדוק ותעביר לנציג. אל תמציא מידע.`;

const history: Anthropic.MessageParam[] = [];
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
console.log('Venue agent ready. Type "exit" to quit.\n');

while (true) {
  const userInput = await rl.question("You: ");
  if (userInput.trim().toLowerCase() === "exit") break;
  if (!userInput.trim()) continue;

  // RAG: מחפשים קטעים רלוונטיים לפני ששולחים למודל
  const hits = await search(userInput);
  console.log("[rag] found:", hits.map((h) => `${h.source} (${h.score.toFixed(2)})`).join(", "));
  const context = hits.map((h) => `[${h.source}]\n${h.text}`).join("\n\n");

  history.push({ role: "user", content: userInput });

  const res = await client.messages.create({
    model: "claude-haiku-5-5",
    max_tokens: 500,
    system: `${SYSTEM_PROMPT}\n\n## מידע מהמסמכים\n${context}`,
    messages: history,
  });

  const reply = res.content
    .filter((b) => b.type === "text")
    .map((b) => (b as Anthropic.TextBlock).text)
    .join("\n");

  if (!reply) {
    console.log("[debug]", res.stop_reason, res.content.map((b) => b.type));
    history.pop();
    continue;
  }

  history.push({ role: "assistant", content: reply });
  console.log(`\nAgent: ${reply}\n`);
}

rl.close();