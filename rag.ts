import { pipeline } from "@huggingface/transformers";
import * as fs from "node:fs";
import * as path from "node:path";

type Chunk = { source: string; text: string; vector: number[] };

// מודל embeddings רב-לשוני (יורד אוטומטית בהרצה הראשונה, ~120MB)
const embedder = await pipeline("feature-extraction", "Xenova/multilingual-e5-small");

async function embed(text: string): Promise<number[]> {
  const out = await embedder(text, { pooling: "mean", normalize: true });
  return Array.from(out.data as Float32Array);
}

// 1. חיתוך: כל קובץ מתחלק לקטעים לפי כותרות ##
function loadChunks(dir: string): { source: string; text: string }[] {
  const chunks: { source: string; text: string }[] = [];
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".md"))) {
    const content = fs.readFileSync(path.join(dir, file), "utf-8");
    for (const section of content.split(/\n(?=## )/)) {
      if (section.trim()) chunks.push({ source: file, text: section.trim() });
    }
  }
  return chunks;
}

// 2. Embeddings: הופכים כל קטע לווקטור, פעם אחת בעלייה
const index: Chunk[] = [];
for (const c of loadChunks("knowledge")) {
  index.push({ ...c, vector: await embed("passage: " + c.text) });
}
console.log(`[rag] indexed ${index.length} chunks`);

// 3. חיפוש: מוצאים את הקטעים הכי דומים לשאלה
export async function search(query: string, k = 3) {
  const q = await embed("query: " + query);
  return index
    .map((c) => ({ ...c, score: c.vector.reduce((s, v, i) => s + v * q[i], 0) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, k);
}