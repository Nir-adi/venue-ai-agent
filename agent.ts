import "dotenv/config";
import Anthropic from "@anthropic-ai/sdk";
import * as readline from "node:readline/promises";
import { search } from "./rag.ts";

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

const SYSTEM_PROMPT = `אתה נציג שירות דיגיטלי של "אחוזת התאנה", אולם אירועים.
בנימוס ובקצרה (עד 3 משפטים).
המטרה שלך: לעזור ללקוחות עם שאלות על האולם ולאסוף פרטים של לקוחות מתעניינים.
תענה רק לפי "מידע מהמסמכים" שמצורף. אם התשובה לא שם, תגיד שתבדוק ותעביר לנציג. אל תמציא מידע.

IMPORTANT: Always reply in Hebrew only, even if the customer writes in English or any other language.`;

const isHebrew = (s: string) => {
  const he = (s.match(/[\u0590-\u05FF]/g) || []).length;
  const en = (s.match(/[A-Za-z]/g) || []).length;
  return he > 0 && he / (he + en) > 0.8;
};

const history: Anthropic.MessageParam[] = [];
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
console.log('Venue agent ready. Type "exit" to quit.\n');

async function ask(system: string): Promise<string> {
  const res = await client.messages.create({
    model: "claude-haiku-5-5",
    max_tokens: 500,
    system,
    messages: history,
  });
  return res.content
    .filter((b) => b.type === "text")
    .map((b) => (b as Anthropic.TextBlock).text)
    .join("\n");
}

while (true) {
  const userInput = await rl.question("You: ");
  if (userInput.trim().toLowerCase() === "exit") break;
  if (!userInput.trim()) continue;

  const hits = await search(userInput);
  console.log("[rag] found:", hits.map((h) => `${h.source} (${h.score.toFixed(2)})`).join(", "));
  const context = hits.map((h) => `[${h.source}]\n${h.text}`).join("\n\n");
  const system = `${SYSTEM_PROMPT}\n\n## מידע מהמסמכים\n${context}`;

  history.push({ role: "user", content: userInput });
  let reply = await ask(system);

  // Guardrail: אם התשובה לא בעברית, מנסים שוב פעם אחת עם הוראה חדה יותר
  if (reply && !isHebrew(reply)) {
    console.log("[guardrail] reply not in Hebrew, retrying");
    reply = await ask(system + "\n\nYour previous reply was not in Hebrew. Reply ONLY in Hebrew.");
  }

  if (!reply) {
    console.log("[debug] empty reply");
    history.pop();
    continue;
  }

  history.push({ role: "assistant", content: reply });
  console.log(`\nAgent: ${reply}\n`);
}

rl.close();