import { pipeline } from "@huggingface/transformers";
import * as fs from "node:fs";
import * as path from "node:path";

type Chunk = { source: string; text: string; vector: number[] };

const embedder = await pipeline("feature-extraction", "Xenova/multilingual-e5-small", { dtype: "q8" });

async function embed(text: string): Promise<number[]> {
  const out = await embedder(text, { pooling: "mean", normalize: true });
  return Array.from(out.data as Float32Array);
}

// ניקוי: ירידות שורה של Windows, תווי כיווניות נסתרים ו-BOM
function clean(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, "");
}

// חיתוך: עוברים שורה-שורה, וכל כותרת ## פותחת קטע חדש
function loadChunks(dir: string): { source: string; text: string }[] {
  const chunks: { source: string; text: string }[] = [];
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".md"))) {
    const content = clean(fs.readFileSync(path.join(dir, file), "utf-8"));
    const sections: string[] = [];
    let current: string[] = [];
    for (const line of content.split("\n")) {
      if (/^\s*\\?##\s/.test(line) && current.join("").trim()) {
        sections.push(current.join("\n"));
        current = [];
      }
      current.push(line);
    }
    if (current.join("").trim()) sections.push(current.join("\n"));

    console.log(`[rag] ${file}: ${sections.length} chunks`);
    if (sections.length === 1) {
      console.log("[rag] debug start of file:", JSON.stringify(content.slice(0, 80)));
    }
    for (const s of sections) chunks.push({ source: file, text: s.trim() });
  }
  return chunks;
}

const index: Chunk[] = [];
for (const c of loadChunks("knowledge")) {
  index.push({ ...c, vector: await embed("passage: " + c.text) });
}
console.log(`[rag] indexed ${index.length} chunks`);

export async function search(query: string, k = 3) {
  const q = await embed("query: " + query);
  return index
    .map((c) => ({ ...c, score: c.vector.reduce((s, v, i) => s + v * q[i], 0) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, k);
}