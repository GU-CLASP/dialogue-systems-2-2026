// Lab 2 VG-B。按 L2-25 到 L2-27 读。页面上的接线在 src/isu.ts 的 L2-28 起。
import { QdrantClient } from "@qdrant/js-client-rest";
import OpenAI from "openai";
import { Move } from "./types";
import { nlu, nluMapping } from "./nlug";

const COLLECTION = "sisu_nlu";

const client = new QdrantClient({ host: "localhost", port: 6333 });

const openai = new OpenAI({
  baseURL: "http://localhost:11434/v1/",
  apiKey: "ollama",
  dangerouslyAllowBrowser: true,
});

async function embed(input: string): Promise<number[]> {
  const result = await openai.embeddings.create({
    model: "qwen3-embedding",
    input,
    dimensions: 384,
  });
  return result.data[0].embedding;
}

// TODO L2-25: 把听懂表灌进 Qdrant
// collection 名叫 sisu_nlu。已经存在就先 deleteCollection，再 createCollection。
// vectors: { size: 384, distance: "Cosine" }，和 Lab 1 的 embedding 维度一样。
// nluMapping 的每一句做一个 point：vector 是 embed(utterance)，payload 是 { utterance, move: moves[0] }。
// upsert 时 wait: true。
export async function seedNlu(): Promise<void> {
  const exists = await client.collectionExists(COLLECTION);
  if (exists) await client.deleteCollection(COLLECTION);
  await client.createCollection(COLLECTION, {
    vectors: { size: 384, distance: "Cosine" },
  });

  const points = [];
  for (const [utterance, moves] of Object.entries(nluMapping)) {
    points.push({
      id: crypto.randomUUID(),
      vector: await embed(utterance),
      payload: {
        utterance,
        move: moves[0],
      },
    });
  }
  await client.upsert(COLLECTION, { wait: true, points });
}

// TODO L2-26: 取最接近的那一句
// query 用 embed(utterance.toLowerCase())，limit: 1，with_payload: true。
// 没有命中，或者 score < 0.7，返回 []。空数组会走到 L2-18，系统道歉。
// 过了阈值就返回 [payload.move]。
export async function retrieveMove(utterance: string): Promise<Move[]> {
  const results = await client.query(COLLECTION, {
    query: await embed(utterance.toLowerCase()),
    limit: 1,
    with_payload: true,
  });
  const hit = results.points?.[0];
  const score = hit?.score ?? 0;
  console.log("retrieval score", score, hit?.payload);
  if (!hit || score < 0.7) return [];
  const move = hit.payload?.move as Move | undefined;
  return move ? [move] : [];
}

let seeding: Promise<void> | null = null;

// 整页只灌一次库。失败时把 seeding 清掉，下次还能再试。
export function ensureNluSeeded(): Promise<void> {
  if (!seeding) {
    seeding = seedNlu().catch((error) => {
      seeding = null;
      throw error;
    });
  }
  return seeding;
}

// TODO L2-27: 先查表，再检索
// 先 nlu(utterance)。length > 0 就直接返回。
// 否则 ensureNluSeeded()，再 retrieveMove。
// catch 里打警告并返回 []。Qdrant 没开时，页面仍走原来的精确表。
export async function nluWithRetrieval(utterance: string): Promise<Move[]> {
  const exact = nlu(utterance);
  if (exact.length > 0) return exact;
  try {
    await ensureNluSeeded();
    return await retrieveMove(utterance);
  } catch (error) {
    console.warn("[VG-B] retrieval failed, using the exact table", error);
    return [];
  }
}