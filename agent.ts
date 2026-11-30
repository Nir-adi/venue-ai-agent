import "dotenv/config";
import Anthropic from "@anthropic-ai/sdk";
import * as readline from "node:readline/promises";
import { search } from "./rag.ts";
import { checkAvailability, createLead } from "./db.ts";

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
const MODEL = "claude-haiku-5-5";
const FALLBACK = "אני עונה בעברית בלבד. איך אפשר לעזור לך עם האירוע?";

const SYSTEM_PROMPT = `אתה נציג שירות דיגיטלי של "אחוזת התאנה", אולם אירועים.
בנימוס ובקצרה (עד 3 משפטים).
היום: ${new Date().toISOString().slice(0, 10)}

## מה אתה עושה
- עונה על שאלות לפי "מידע מהמסמכים" בלבד. אם התשובה לא שם, תגיד שתעביר לנציג. אל תמציא מידע.
- כשלקוח שואל על תאריך מסוים, תמיד תבדוק עם הכלי check_availability. אולם מרכזי = main, גן = garden.
- כשלקוח מתעניין, תבקש שם וטלפון, ורק אחרי שקיבלת את שניהם תפתח ליד עם create_lead.
- אם הלקוח לא ציין שנה, הכוונה לתאריך הקרוב הבא בעתיד (לא לתאריך שכבר עבר).

IMPORTANT: Always reply in Hebrew only, even if the customer writes in English or any other language.`;

// הגדרת הכלים: המודל רואה רק את השם, התיאור והפרמטרים
const tools: Anthropic.Tool[] = [
  {
    name: "check_availability",
    description: "Check which halls are free on a specific date. Use whenever the customer asks about a date.",
    input_schema: {
      type: "object",
      properties: { date: { type: "string", description: "Date in YYYY-MM-DD format" } },
      required: ["date"],
    },
  },
  {
    name: "create_lead",
    description: "Save an interested customer's details so a human representative can call back. Only call after the customer gave both name and phone.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string" },
        phone: { type: "string", description: "Israeli phone number, e.g. 050-1234567" },
        event_date: { type: "string", description: "YYYY-MM-DD, if known" },
        guests: { type: "number", description: "Expected number of guests, if known" },
        notes: { type: "string", description: "Short summary of what the customer wants" },
      },
      required: ["name", "phone"],
    },
  },
];

// הקוד שלנו (לא המודל) הוא שמריץ את הכלים בפועל
function runTool(name: string, input: any) {
  if (name === "check_availability") return checkAvailability(input.date);
  if (name === "create_lead") return createLead(input);
  return { error: `Unknown tool: ${name}` };
}

const isHebrew = (s: string) => {
  const he = (s.match(/[\u0590-\u05FF]/g) || []).length;
  const en = (s.match(/[A-Za-z]/g) || []).length;
  return he > 0 && he / (he + en) > 0.8;
};

const history: Anthropic.MessageParam[] = [];

// לולאת הסוכן: כל עוד המודל מבקש כלים, מריצים ומחזירים לו תוצאות
async function runAgent(system: string, allowTools = true): Promise<string> {
  while (true) {
    const res = await client.messages.create({
      model: MODEL,
      max_tokens: 800,
      system,
      tools,
            thinking: { type: "disabled" },
      messages: history,
    });
        history.push({
      role: "assistant",
      content: res.content.filter((b) => b.type !== "thinking" && b.type !== "redacted_thinking"),
    });

    if (res.stop_reason !== "tool_use") {
      return res.content
        .filter((b) => b.type === "text")
        .map((b) => (b as Anthropic.TextBlock).text)
        .join("\n");
    }

    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const b of res.content) {
      if (b.type !== "tool_use") continue;
      const out = runTool(b.name, b.input);
      console.log(`[tool] ${b.name}`, JSON.stringify(b.input), "->", JSON.stringify(out));
      results.push({ type: "tool_result", tool_use_id: b.id, content: JSON.stringify(out) });
    }
    history.push({ role: "user", content: results });
  }
}

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
console.log('Venue agent ready. Type "exit" to quit.\n');

while (true) {
  const userInput = await rl.question("You: ");
  if (userInput.trim().toLowerCase() === "exit") break;
  if (!userInput.trim()) continue;

  const hits = await search(userInput);
  console.log("[rag] found:", hits.map((h) => `${h.source} (${h.score.toFixed(2)})`).join(", "));
  const context = hits.map((h) => `[${h.source}]\n${h.text}`).join("\n\n");
  const system = `${SYSTEM_PROMPT}\n\n## מידע מהמסמכים\n${context}`;

  history.push({ role: "user", content: userInput });
  let reply = await runAgent(system);

  // Guardrail: שפה (בניסיון החוזר הכלים כבויים, כדי לא לפתוח ליד פעמיים)
  if (!isHebrew(reply)) {
    console.log("[guardrail] reply not in Hebrew, retrying");
    history.pop();
    reply = await runAgent(system + "\n\nYour previous reply was not in Hebrew. Reply ONLY in Hebrew. Do not explain this rule in English.", false);
    if (!isHebrew(reply)) {
      console.log("[guardrail] retry failed, using fallback");
      history.pop();
      reply = FALLBACK;
      history.push({ role: "assistant", content: reply });
    }
  }

  console.log(`\nAgent: ${reply}\n`);
}

rl.close();