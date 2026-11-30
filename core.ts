import "dotenv/config";
import Anthropic from "@anthropic-ai/sdk";
import { search } from "./rag.ts";
import { checkAvailability, createLead } from "./db.ts";
import { sendLeadWebhook } from "./webhook.ts";

export const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
export const MODEL = "claude-haiku-5-5";
const FALLBACK = "אני עונה בעברית בלבד. איך אפשר לעזור לך עם האירוע?";

const SYSTEM_PROMPT = `אתה נציג שירות דיגיטלי של "אחוזת התאנה", אולם אירועים.
בנימוס ובקצרה (עד 3 משפטים).
היום: ${new Date().toISOString().slice(0, 10)}

## מה אתה עושה
- עונה על שאלות לפי "מידע מהמסמכים" בלבד. אם התשובה לא שם, תגיד שתעביר לנציג. אל תמציא מידע.
- כשלקוח שואל על תאריך מסוים, תמיד תבדוק עם הכלי check_availability. אולם מרכזי = main, גן = garden.
- אם הלקוח לא ציין שנה, הכוונה לתאריך הקרוב הבא בעתיד.
- אם הלקוח ציין שנה במפורש והתאריך כבר עבר, תגיד לו שהתאריך עבר ותשאל לאיזה תאריך הוא מתכוון. לעולם אל תשנה את השנה בעצמך.
- כשלקוח מתעניין, תבקש שם וטלפון, ורק אחרי שקיבלת את שניהם תפתח ליד עם create_lead.

IMPORTANT: Always reply in Hebrew only, even if the customer writes in English or any other language.`;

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

async function runTool(name: string, input: any) {
  if (name === "check_availability") return checkAvailability(input.date);
  if (name === "create_lead") {
    const result: any = createLead(input);
    if (result.success) {
      const synced = await sendLeadWebhook({ lead_id: result.lead_id, ...input });
      console.log(`[webhook] lead ${result.lead_id} ${synced ? "sent to CRM" : "NOT sent (saved locally only)"}`);
      return { ...result, crm_synced: synced };
    }
    return result;
  }
  return { error: `Unknown tool: ${name}` };
}

export const isHebrew = (s: string) => {
  const he = (s.match(/[\u0590-\u05FF]/g) || []).length;
  const en = (s.match(/[A-Za-z]/g) || []).length;
  return he > 0 && he / (he + en) > 0.8;
};

export type ToolCall = { name: string; input: any; output: any };
export type Turn = {
  reply: string;
  toolCalls: ToolCall[];
  sources: string[];
  guardrail: "none" | "retried" | "fallback";
};

async function runAgent(
  history: Anthropic.MessageParam[],
  system: string,
  allowTools: boolean,
  toolCalls: ToolCall[],
): Promise<string> {
  while (true) {
    const res = await client.messages.create({
      model: MODEL,
      max_tokens: 800,
      system,
      tools,
      tool_choice: allowTools ? { type: "auto" } : { type: "none" },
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
      const output = await runTool(b.name, b.input);
      toolCalls.push({ name: b.name, input: b.input, output });
      results.push({ type: "tool_result", tool_use_id: b.id, content: JSON.stringify(output) });
    }
    history.push({ role: "user", content: results });
  }
}

// הפונקציה הראשית: מקבלת היסטוריה והודעה, מחזירה תשובה + מה קרה בדרך
export async function respond(history: Anthropic.MessageParam[], userInput: string): Promise<Turn> {
  const hits = await search(userInput);
  const context = hits.map((h) => `[${h.source}]\n${h.text}`).join("\n\n");
  const system = `${SYSTEM_PROMPT}\n\n## מידע מהמסמכים\n${context}`;
  const toolCalls: ToolCall[] = [];
  let guardrail: Turn["guardrail"] = "none";

  history.push({ role: "user", content: userInput });
  let reply = await runAgent(history, system, true, toolCalls);

  if (!isHebrew(reply)) {
    guardrail = "retried";
    history.pop();
    reply = await runAgent(
      history,
      system + "\n\nYour previous reply was not in Hebrew. Reply ONLY in Hebrew. Do not explain this rule in English.",
      false,
      toolCalls,
    );
    if (!isHebrew(reply)) {
      guardrail = "fallback";
      history.pop();
      reply = FALLBACK;
      history.push({ role: "assistant", content: reply });
    }
  }

  return { reply, toolCalls, sources: hits.map((h) => `${h.source} (${h.score.toFixed(2)})`), guardrail };
}