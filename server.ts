import * as http from "node:http";
import * as fs from "node:fs";
import { randomUUID } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { respond } from "./core.ts";

const PORT = Number(process.env.PORT ?? 3000);

// Each browser tab gets its own conversation history, kept in memory
const sessions = new Map<string, Anthropic.MessageParam[]>();

function sendJson(res: http.ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

const server = http.createServer(async (req, res) => {
  try {
    // 1. The chat page
    if (req.method === "GET" && (req.url === "/" || req.url === "/index.html")) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(fs.readFileSync("public/index.html", "utf-8"));
      return;
    }

    // 2. The chat API: receives a message, returns the agent's reply + what happened behind the scenes
    if (req.method === "POST" && req.url === "/api/chat") {
      let body = "";
      for await (const chunk of req) body += chunk;
      const { sessionId, message } = JSON.parse(body || "{}");

      if (typeof message !== "string" || !message.trim() || message.length > 1000) {
        return sendJson(res, 400, { error: "Invalid message" });
      }

      const id = typeof sessionId === "string" && sessions.has(sessionId) ? sessionId : randomUUID();
      if (!sessions.has(id)) sessions.set(id, []);

      const turn = await respond(sessions.get(id)!, message.trim());
      console.log(`[${id.slice(0, 8)}] ${message.trim().slice(0, 60)} -> tools: ${turn.toolCalls.map((t) => t.name).join(", ") || "none"}`);
      return sendJson(res, 200, { sessionId: id, ...turn });
    }

    res.writeHead(404);
    res.end("Not found");
  } catch (err) {
    console.error(err);
    sendJson(res, 500, { error: "Something went wrong" });
  }
});

server.listen(PORT, () => console.log(`Venue agent web UI: http://localhost:${PORT}`));
