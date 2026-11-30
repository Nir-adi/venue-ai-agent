import "dotenv/config";
import Anthropic from "@anthropic-ai/sdk";
import * as readline from "node:readline/promises";

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

// 1. System Prompt: התדריך הקבוע של הסוכן
const SYSTEM_PROMPT = `אתה נציג שירות דיגיטלי של "אחוזת התאנה", אולם אירועים.
תענה תמיד בעברית, בנימוס ובקצרה (עד 3 משפטים).
המטרה שלך: לעזור ללקוחות עם שאלות על האולם ולאסוף פרטים של לקוחות מתעניינים.
אם אתה לא יודע משהו, תגיד בכנות שתבדוק ותעביר לנציג. אל תמציא מידע.`;

// 2. היסטוריית השיחה: ככה הסוכן "זוכר" מה נאמר קודם
const history: Anthropic.MessageParam[] = [];

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
console.log('Venue agent ready. Type "exit" to quit.\n');

// 3. לולאת השיחה
while (true) {
  const userInput = await rl.question("You: ");
  if (userInput.trim().toLowerCase() === "exit") break;
  if (!userInput.trim()) continue;

  history.push({ role: "user", content: userInput });

  const res = await client.messages.create({
    model: "claude-haiku-5-5",
    max_tokens: 500,
    system: SYSTEM_PROMPT,
    messages: history,
  });

  // אוספים את כל בלוקי הטקסט בתשובה
  const reply = res.content
    .filter((b) => b.type === "text")
    .map((b) => (b as Anthropic.TextBlock).text)
    .join("\n");

  if (!reply) {
    console.log("[debug]", res.stop_reason, res.content.map((b) => b.type));
    history.pop(); // מוחקים את השאלה שלא נענתה כדי לא לשבור את השיחה
    continue;
  }

  history.push({ role: "assistant", content: reply });
  console.log(`\nAgent: ${reply}\n`);
}

rl.close();