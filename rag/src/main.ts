#!/usr/bin/env node

// Lab 1 建库。本文件按 L1-3 到 L1-9 读。对话在 starter/src/dm.ts，从 L1-10 接着看。
import { Command } from "commander";
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { readFile, readdir } from "node:fs/promises";
import { join, basename } from "node:path";
import { QdrantClient } from "@qdrant/js-client-rest";
import { v4 as uuidv4 } from "uuid";
import OpenAI from "openai";

/** 连本机 Docker 里的 Qdrant（端口 6333） */
const client = new QdrantClient({ host: "localhost", port: 6333 });

/** 连 Ollama，用来算向量 embedding（以及以后若需要也可聊天） */
const openai = new OpenAI({
  baseURL: "http://localhost:11434/v1/",
  apiKey: "ollama",
  dangerouslyAllowBrowser: true,
});

const program = new Command();
program.name("npx tsx src/main.ts").description("Qdrant CLI").version("1.0.0");

// TODO L1-3: embed
// 调 Ollama 的 embeddings.create。模型 qwen3-embedding，dimensions: 384。
// createCollection 的 size 也是 384。dm.ts 里查库用的是同一个函数，维度不一致 Qdrant 会拒。
const embed = async (input: string) =>
  openai.embeddings
    .create({
      model: "qwen3-embedding",
      input: input,
      dimensions: 384,
    })
    .then((result) => result.data[0].embedding);

export function hello(name: string, options: any) {
  const message = `Hello, ${name}!`;
  return options.uppercase ? message.toUpperCase() : message;
}

/** Commander demonstration */
program
  .command("hello")
  .argument("<name>")
  .action((name, options) => {
    console.log(hello(name, options));
  });

// TODO L1-4: 把一个 txt 切成块
// RecursiveCharacterTextSplitter。chunkSize: 500，chunkOverlap: 50。
// separators 第一个是 "\n\n\n"：labs/lab1/data 里爬出来的章节就是用这个分开的。
const makeChunksFromFile = async (filepath: string) => {
  const splitter = new RecursiveCharacterTextSplitter({
    chunkSize: 500,
    chunkOverlap: 50,
    separators: ["\n\n\n", "\n\n", "\n", ". ", " "],
  });

  const document = await readFile(filepath, "utf8");
  const chunks = await splitter.splitText(document);
  return chunks;
};

/**
 * 简易进度条（类似 tqdm），同一行刷新：
 *   [ 3/21] 14% |███░░░░░░░░░░░░░░░░░| page-002-....txt
 */
const renderProgress = (
  current: number,
  total: number,
  label: string,
  width = 20,
) => {
  const ratio = total === 0 ? 1 : current / total;
  const filled = Math.round(ratio * width);
  const bar = "█".repeat(filled) + "░".repeat(width - filled);
  const pct = String(Math.floor(ratio * 100)).padStart(3, " ");
  const cur = String(current).padStart(String(total).length, " ");
  // \r 回到行首覆盖；process.stdout 才能做单行刷新
  process.stdout.write(
    `\r[${cur}/${total}] ${pct}% |${bar}| ${label}`.padEnd(100),
  );
  if (current >= total) process.stdout.write("\n");
};

// TODO L1-5: 每一块变成一个 point
// id 用 uuid。vector 是 L1-3 的 embedding。
// payload.text 是原文，dm.ts 的 retrieve 读的就是这个字段。
// payload.source 是文件名，queryCollection 打日志时用来看命中了哪一页。
const chunksToPoints = async (
  chunks: string[],
  sourcePath: string,
  onChunk?: (done: number, total: number) => void,
) => {
  const source = basename(sourcePath);
  const points = [];
  for (let i = 0; i < chunks.length; i++) {
    const embedding = await embed(chunks[i]);
    points.push({
      id: uuidv4(),
      vector: embedding,
      payload: {
        text: chunks[i],
        source,
      },
    });
    onChunk?.(i + 1, chunks.length);
  }
  return points;
};

program
  .command("split")
  .description("Split file at <path> into chunks and print.")
  .argument("<path>", "file path")
  .action(async (path, _options) => {
    const chunks = await makeChunksFromFile(path);
    chunks.forEach((c, ix) => console.log(ix, "\n", c));
  });

// TODO L1-6: createCollection
// client.createCollection。vectors: { size: 384, distance: "Cosine" }。
// 名字后面 addFolder 和 dm.ts 的 RAG_COLLECTION 要用同一个，现在是 gu_support_all。
program
  .command("createCollection")
  .description("Create a collection")
  .argument("<name>", "collection name")
  .action(async (name) => {
    await client.createCollection(name, {
      vectors: { size: 384, distance: "Cosine" },
    });
    console.log(`Succesfully created collection: ${name}`);
  });

// TODO L1-7: addData
// 一个文件：makeChunksFromFile，再 chunksToPoints，再 client.upsert(collection, { wait: true, points })。
// wait: true 表示写完才返回。L1-8 对每个文件做的就是这一串。
program
  .command("addData")
  .description("Chunk data at <path> and add it to a collection.")
  .argument("<collection>", "collection name")
  .argument("<path>", "file path")
  .action(async (collection, path) => {
    const chunks = await makeChunksFromFile(path);
    const points = await chunksToPoints(chunks, path);
    console.log(
      `Done chunking into ${chunks.length} documents. Adding them into collection: ${collection}...`,
    );
    await client.upsert(collection, { wait: true, points: points });
    console.log(
      `Succesfully added ${chunks.length} document into collection: ${collection}`,
    );
  });

// TODO L1-8: addFolder
// readdir 里只留 .txt。逐个文件走 L1-7，不要 Promise.all，避免一次把 Ollama 打满。
// 命令：npx tsx src/main.ts addFolder gu_support_all ../labs/lab1/data
program
  .command("addFolder")
  .description("Add all .txt files from a folder into a collection.")
  .argument("<collection>", "collection name")
  .argument("<folder>", "folder path")
  .action(async (collection, folder) => {
    // 1) 列出文件夹中的 .txt
    const files = (await readdir(folder))
      .filter((name) => name.endsWith(".txt"))
      .map((name) => join(folder, name));

    console.log(`Found ${files.length} .txt files in ${folder}`);

    // 2) 逐个文件：切块 → embedding → upsert（顺序处理，避免一次打爆 Ollama）
    for (let i = 0; i < files.length; i++) {
      const filePath = files[i];
      const name = basename(filePath);
      console.log(`\nFile ${i + 1}/${files.length}: ${name}`);

      const chunks = await makeChunksFromFile(filePath);
      const points = await chunksToPoints(chunks, filePath, (done, total) => {
        renderProgress(done, total, `embed ${name}`);
      });

      process.stdout.write("  upserting to Qdrant...");
      await client.upsert(collection, { wait: true, points });
      process.stdout.write(" done.\n");

      // 文件级总进度
      renderProgress(i + 1, files.length, "files complete");
    }

    console.log(`\nDone. Added ${files.length} files into ${collection}`);
  });

// TODO L1-9: queryCollection
// 先 embed(query)，再 client.query。with_payload: true，query 是那个向量。
// -k / --limit 默认 5。VG 里改返回条数，改的就是这个 limit。
// dm.ts 的 retrieve 也是 limit: 5，和这里的默认值对齐。
program
  .command("queryCollection")
  .description("Query the collection")
  .argument("<collection>", "collection name")
  .argument("<query>", "text of the query")
  .option("-k, --limit <n>", "number of results to return", "5")
  .action(async (collection, query, options) => {
    const limit = Number(options.limit) || 5;
    const embedding = await embed(query);
    const results = await client.query(collection, {
      with_payload: true,
      query: embedding,
      limit,
    });
    // Compact print for VG top-k experiments
    console.log(`limit=${limit}, hits=${results.points?.length ?? 0}`);
    for (const [i, p] of (results.points ?? []).entries()) {
      const payload = p.payload as { text?: string; source?: string } | null;
      const text = (payload?.text ?? "").replace(/\s+/g, " ").slice(0, 120);
      console.log(
        `#${i + 1} score=${p.score?.toFixed(4)} source=${payload?.source ?? "?"} | ${text}`,
      );
    }
  });

program.parse();
