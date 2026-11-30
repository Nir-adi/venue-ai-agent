import * as http from "node:http";
import * as fs from "node:fs";
import { randomUUID } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { respond } from "./core.ts";

const PORT = Number(process.env.PORT ?? 3000);

// --- Cost protection for the public demo (all configurable with env vars) ---
const LIMIT_PER_IP_PER_HOUR = Number(process.env.RATE_LIMIT_PER_IP ?? 30);
const DAILY_MESSAGE_CAP = Number(process.env.DAILY_MESSAGE_CAP ?? 300);
const MAX_MESSAGES_PER_SESSION = 40;
const MAX_SESSIONS = 500;

// Each browser tab gets its own conversation history, kept in memory
const sessions = new Map<string, Anthropic.MessageParam[]>();

const ipHits = new Map<string, number[]>();
let today = "";
let todayCount = 0;

function checkLimits(ip: string): string | null {
  const now = Date.now();
  const recent = (ipHits.get(ip) ?? []).filter((t) => now - t < 60 * 60 * 1000);
  if (recent.length >= LIMIT_PER_IP_PER_HOUR) {
    return "הגעתם למגבלת ההודעות של הדמו. נסו שוב בעוד שעה.";
  }
  const day = new Date().toISOString().slice(0, 10);
  if (day !== today) {
    today = day;
    todayCount = 0;
  }
  if (todayCount >= DAILY_MESSAGE_CAP) {
    return "הדמו הגיע למכסה היומית שלו. נסו שוב מחר.";
  }
  recent.push(now);
  ipHits.set(ip, recent);
  todayCount++;
  return null;
}

function clientIp(req: http.IncomingMessage): string {
  const fwd = req.headers["x-forwarded-for"];
  const first = Array.isArray(fwd) ? fwd[0] : fwd?.split(",")[0];
  return (first ?? req.socket.remoteAddress ?? "unknown").trim();
}

function sendJson(res: http.ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

const server = http.createServer(async (req, res) => {
  try {
    // 1. The chat page
    if (req.method === "GET" && (req.url === "/" || req.url === "/index.html")) {
      const html = fs.readFileSync("public/index.html", "utf-8"); // read first, so a missing file can't crash the server
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(html);
      return;
    }

    // 2. Health check (used by the hosting platform)
    if (req.method === "GET" && req.url === "/health") {
      return sendJson(res, 200, { ok: true });
    }

    // 3. The chat API
    if (req.method === "POST" && req.url === "/api/chat") {
      let body = "";
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 10_000) return sendJson(res, 413, { error: "Too large" });
      }
      const { sessionId, message } = JSON.parse(body || "{}");

      if (typeof message !== "string" || !message.trim() || message.length > 1000) {
        return sendJson(res, 400, { error: "Invalid message" });
      }

      const limited = checkLimits(clientIp(req));
      if (limited) return sendJson(res, 429, { error: "Rate limited", message: limited });

      const id = typeof sessionId === "string" && sessions.has(sessionId) ? sessionId : randomUUID();
      if (!sessions.has(id)) {
        if (sessions.size >= MAX_SESSIONS) sessions.delete(sessions.keys().next().value!); // drop oldest
        sessions.set(id, []);
      }
      const history = sessions.get(id)!;
      if (history.length >= MAX_MESSAGES_PER_SESSION) {
        return sendJson(res, 429, { error: "Session full", message: "השיחה ארוכה מדי. לחצו על 'שיחה חדשה' כדי להתחיל מחדש." });
      }

      const turn = await respond(history, message.trim());
      console.log(`[${id.slice(0, 8)}] ${message.trim().slice(0, 60)} -> tools: ${turn.toolCalls.map((t) => t.name).join(", ") || "none"}`);
      return sendJson(res, 200, { sessionId: id, ...turn });
    }

    res.writeHead(404);
    res.end("Not found");
  } catch (err) {
    console.error(err);
    if (!res.headersSent) sendJson(res, 500, { error: "Something went wrong" });
    else res.end();
  }
});

server.listen(PORT, () => console.log(`Venue agent web UI: http://localhost:${PORT}`));
