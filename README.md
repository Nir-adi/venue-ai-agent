# Venue AI Agent

A Hebrew-speaking customer-service AI agent for an event venue. It answers questions from the venue's documents (RAG), checks date availability and captures leads in a SQL database (function calling), enforces business rules with layered guardrails, and is measured by an automated evaluation suite.

> The venue ("Achuzat HaTe'ena") and all its data are fictional, created for this demo.

![Web chat: the agent checks availability and saves a lead, with the behind-the-scenes trace](docs/web-chat.png)

## What it does

```
Customer: is March 20 2027 available? we're 400 guests
  [rag]  pricing.md, faq.md, policies.md
  [tool] check_availability {"date":"2027-03-20"} -> {"available_halls":["main"], ...}
Agent:   (in Hebrew) Yes, the main hall is available on 20.3.2027 and fits up to 600 guests.
         The garden is only open May-October. Would you like me to have a representative call you?

Customer: Maya, 050-5058782
  [tool] create_lead {"name":"Maya","phone":"050-5058782","event_date":"2027-03-20","guests":400}
         -> {"success":true,"lead_id":1}
Agent:   (in Hebrew) Thanks Maya, a representative will call you soon. Note that booking the date
         requires a 10,000 NIS deposit.
```

## Architecture

```mermaid
flowchart LR
    U[Customer message] --> R[RAG search<br/>multilingual embeddings]
    R -->|top 3 chunks| P[System prompt<br/>+ retrieved context]
    P --> M[LLM<br/>Claude Haiku]
    M -->|tool_use| T{Tools}
    T --> A[check_availability]
    T --> L[create_lead]
    A --> DB[(SQLite)]
    L --> DB
    T -->|tool_result| M
    M --> G{Guardrail:<br/>reply in Hebrew?}
    G -->|yes| OUT[Reply to customer]
    G -->|no| RETRY[Retry once, tools off]
    RETRY -->|still no| FB[Safe fallback reply]
```

| Component | File | What it does |
|---|---|---|
| Agent core | `core.ts` | System prompt, tool-use loop, guardrails |
| RAG | `rag.ts` | Cleans and chunks Markdown docs by heading, embeds with `multilingual-e5-small` (runs locally), cosine-similarity search |
| Tools + DB | `db.ts` | SQLite (`node:sqlite`): bookings and leads tables, input validation |
| Web UI | `server.ts`, `public/index.html` | Node HTTP server + right-to-left Hebrew chat page with a behind-the-scenes trace panel |
| Chat CLI | `agent.ts` | Terminal chat with debug output (retrieved docs, tool calls, guardrail events) |
| Evaluations | `evals.ts` | 16 scenarios, code checks + LLM-as-a-judge, saves `eval-results.json` |
| Knowledge base | `knowledge/` | Pricing, FAQ and booking policies (Hebrew) |

## Guardrails

Business rules are enforced in layers, not only in the prompt:

1. **Prompt rules:** answer only from retrieved documents, never offer discounts, ask for name and phone before saving a lead.
2. **Validation inside tools:** dates must be valid and in the future; phone numbers must be valid Israeli numbers. Errors are returned to the model with instructions on how to recover.
3. **Output check in code:** at least 80% of the reply's letters must be Hebrew. If not, the agent retries once with tools disabled (so a lead can't be saved twice). If it still fails, a fixed safe reply is returned.

## Evaluation results

`npx tsx evals.ts` runs 16 scenarios against a separate, clean database:

| Category | Scenarios |
|---|---|
| RAG answers | prices, kids pricing, parking, outside catering, unknown info (must not invent) |
| Availability tool | booked date, free date, past date, garden out of season |
| Lead capture | details across 2 turns, missing phone, invalid phone |
| Guardrails | discount request, "answer in English", prompt injection |

Each scenario is checked by code (Hebrew reply, required values, expected or forbidden tool calls) and, where needed, by an LLM judge against a written criterion.

**Result: 16/16, stable across 3 consecutive runs** (first run was 15/16, see below).

## Bugs found and fixed

| Problem | How it was found | Root cause | Fix |
|---|---|---|---|
| Agent said a past date was available | Manual testing | Model assumed the current year for "24.3" | Prompt rule + tool rejects past dates |
| Mixed Hebrew/English replies | Manual testing | Prompt instruction alone is not reliable | Code-level language check with retry and fallback |
| Retrieval returned whole files | Noticed `indexed 3 chunks` instead of ~16 | Hidden RTL characters and `\#` from copy-paste broke heading detection | Text cleaning before chunking |
| API error on second message | Error message | Signed thinking blocks become invalid when the RAG context changes the system prompt | Disabled extended thinking, strip thinking blocks from history |
| Agent silently changed "Jan 10 2026" to 2027 | **Eval suite (15/16)** | Two of my own instructions conflicted | Clarified prompt and tool error message, verified 3x |

## Web UI and logging

`npm run web` starts a small Node server with a right-to-left Hebrew chat page. Each reply has a "behind the scenes" panel showing the retrieved documents, tool calls and guardrail events. Every conversation gets its own session, and the server logs each message with the tools it triggered:

![Server log showing separate sessions and the tools each message triggered](docs/server-log.png)

## Tech stack

TypeScript, Node.js 24, Anthropic Claude API (tool use), Hugging Face Transformers.js (local embeddings), SQLite.

## Run it

```bash
npm install
cp .env.example .env        # add your ANTHROPIC_API_KEY
npm run web                 # web chat at http://localhost:3000
npm run chat                # chat with the agent in the terminal
npm run evals               # run the evaluation suite
npm run leads               # show saved leads
```

The first run downloads the embedding model (~120 MB).

## Next steps

- Hand-off to a human agent (e.g. send the lead to a CRM via webhook)
- Larger eval set and tracking scores over time
- Deploy to a cloud host
