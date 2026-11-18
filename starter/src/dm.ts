// Lab 1 对话。本文件按 L1-10 到 L1-28 从上往下读。类型是 L1-1、L1-2，建库是 L1-3 到 L1-9。
import { assign, createActor, fromPromise, setup } from "xstate";
import { Settings, speechstate } from "speechstate";
import { KEY, REGION, TOKEN_ENDPOINT } from "./credentials";
import { DMContext, DMEvents } from "./types";
import OpenAI from "openai";
import { QdrantClient } from "@qdrant/js-client-rest";
import { furstate } from "./furstate/main.ts";

const qdrant = new QdrantClient({ host: "localhost", port: 6333 });
const RAG_COLLECTION = "gu_support_all"; // 和 L1-6、L1-8 建库时的名字一致

// TODO L1-10: 连 Ollama
// baseURL 是 http://localhost:11434/v1/，apiKey 写 "ollama" 即可。dangerouslyAllowBrowser: true，因为这段跑在页面里。
// chat.completions 和 embeddings 都走这个客户端。模型和 L1-3 的建库是同一个 Ollama。
const openai = new OpenAI({
  baseURL: "http://localhost:11434/v1/",
  apiKey: "ollama",
  dangerouslyAllowBrowser: true,
});

// TODO L1-11: 问句变成向量
// 和 rag/src/main.ts 的 L1-3 同一组参数：model "qwen3-embedding"，dimensions: 384。
// retrieve 拿返回的数组去 qdrant.query。维度和 collection 的 size 必须一样。
const embed = async (input: string) =>
  openai.embeddings
    .create({
      model: "qwen3-embedding",
      input,
      dimensions: 384,
    })
    .then((r) => r.data[0].embedding);

const azureCredentials = {
  endpoint: TOKEN_ENDPOINT,
  key: KEY,
};

/** backup: Azure access via FLoV proxy
const azureProxyCredentials = {
  proxyUrl: "https://rndserv.flov.gu.se:4000/api/token",
  key: "",
  };
*/

const settings: Settings = {
  azureCredentials: azureCredentials,
  azureRegion: REGION,
  asrDefaultCompleteTimeout: 0,
  asrDefaultNoInputTimeout: 5000,
  locale: "en-US",
  ttsDefaultVoice: "en-US-DavisNeural",
  bargeIn: false,
};

// TODO L1-12: 暂停口令
// 小写再 trim。整句是 stop、pause、goodbye、good bye、exit，或者包含 "stop listening"、"that's all"。
// Ask 的 LISTEN_COMPLETE 第一条 guard 用它。命中就去 Paused，不检索、不调 LLM。
function isStopCommand(utterance: string) {
  const t = utterance.toLowerCase().trim();
  return (
    t === "stop" ||
    t === "pause" ||
    t === "goodbye" ||
    t === "good bye" ||
    t === "exit" ||
    t.includes("stop listening") ||
    t.includes("that's all")
  );
}

const dmMachine = setup({
  types: {
    context: {} as DMContext,
    events: {} as DMEvents,
  },
  actions: {
    // TODO L1-13: 说、听、停
    // spst.speak 发 { type: "SPEAK", value: { utterance } }。
    // spst.listen 发 { type: "LISTEN" }。
    // 下面的 spst.stop 发 { type: "STOP" }。
    // Lab 1 的 spstRef 是 SpeechState。Lab 3 换成 furstate 之后，这三个事件名不变；furstate 的 TODO 2C、4、5 负责真正发出去。
    "spst.speak": ({ context }, params: { utterance: string }) =>
      context.spstRef.send({
        type: "SPEAK",
        value: {
          utterance: params.utterance,
        },
      }),

    "spst.listen": ({ context }) =>
      context.spstRef.send({
        type: "LISTEN",
      }),

    // TODO L1-14: 开场白写进 messages
    // assign 追加一条 { role: "assistant", content: "Hi! I'm Altlas. How can I help you?" }。
    // WaitToStart 的 CLICK 调用它。Speaking 朗读的是 messages 的最后一条，所以下一状态会把这句说出来。
    appendGreeting: assign(({ context }) => ({
      messages: [
        ...context.messages,
        { role: "assistant" as const, content: "Hi! I'm Altlas. How can I help you?" },
      ],
    })),

    // TODO L1-15: 用户那句写进 messages
    // 文字取 context.lastResult?.[0]?.utterance，没有就用空字符串。
    // role 是 "user"。Ask 在去 Retrieve 或 Paused 时调用，所以 LLM 能看见之前每一轮。
    appendUserFromSpeech: assign(({ context }) => {
      const utterance = context.lastResult?.[0]?.utterance ?? "";
      return {
        messages: [
          ...context.messages,
          { role: "user" as const, content: utterance },
        ],
      };
    }),

    // TODO L1-16: LLM 的回复写进 messages
    // event.output 就是 chatCompletion return 的 { role: "assistant", content }。
    // ChatCompletion 的 onDone 调用它，然后回到 Speaking，把这条念出来。
    appendAssistantFromLLM: assign(({ context, event }) => {
      const message = (
        event as { output: { role: "assistant"; content: string } }
      ).output;
      return {
        messages: [...context.messages, message],
      };
    }),

    // L1-13 的 STOP。暂停时调用。furstate TODO 5 收到后连发 listen.stop 和 speak.stop。
    "spst.stop": ({ context }) =>
      context.spstRef.send({ type: "STOP" }),
  },
  actors: {
    // TODO L1-17: chatCompletion
    // fromPromise。input 是 { messages, ragContext }。
    // 下面先做 L1-18 的增强，再 openai.chat.completions.create，model: "llama3.2"。
    // return { role: "assistant", content }。这个对象就是 L1-16 的 event.output。
    chatCompletion: fromPromise(
      async ({
        input,
      }: {
        input: {
          messages: DMContext["messages"];
          ragContext: string;
        };
      }) => {
        const baseSystem =
          input.messages.find((m) => m.role === "system")?.content ??
          "You are a friendly voice assistant. Keep replies very short.";

        // TODO L1-18: 把检索结果拼进 system
        // history 去掉原来的 system，只留 user 和 assistant。
        // augmentedSystem = 原来的 system + “用下面的文档、没有就说不知道、回答要短” + RELEVANT DOCUMENTS。
        // ragContext 为空时，文档那一段写成 "(no documents retrieved)"。
        // messagesForLLM 第一条是这条新 system，后面接 history。
        const history = input.messages.filter((m) => m.role !== "system");

        const augmentedSystem = `${baseSystem}

You help University of Gothenburg students. Use the documents below when relevant.
If the documents do not contain the answer, say you don't know. Do not invent facts.
Keep replies very short for speech.

RELEVANT DOCUMENTS:
${input.ragContext || "(no documents retrieved)"}
`;

        const messagesForLLM = [
          { role: "system" as const, content: augmentedSystem },
          ...history,
        ];

        console.log("[LLM] calling ollama; rag chars:", input.ragContext.length);
        try {
          const response = await openai.chat.completions.create({
            model: "llama3.2",
            messages: messagesForLLM,
          });
          const content = response.choices[0]?.message?.content ?? "";
          console.log("[LLM] reply:", content);
          return { role: "assistant" as const, content };
        } catch (err) {
          console.error("[LLM] failed:", err);
          throw err;
        }
      },
    ),

    // TODO L1-19: retrieve
    // input.query 是用户刚说的那句。先 L1-11 的 embed，再 qdrant.query。
    // collection 是 gu_support_all。with_payload: true，limit: 5，和 L1-9 的默认条数一样。
    // 每个 point 取 payload.text，用 "\n\n---\n\n" 拼成一个字符串返回。ChatCompletion 把它放进 ragContext。
    retrieve: fromPromise(
      async ({ input }: { input: { query: string } }) => {
        console.log("[RAG] query:", input.query);
        const vector = await embed(input.query);
        const results = await qdrant.query(RAG_COLLECTION, {
          query: vector,
          with_payload: true,
          limit: 5,
        });
        const texts = (results.points ?? [])
          .map((p) => (p.payload as { text?: string } | null)?.text ?? "")
          .filter(Boolean);
        const ragContext = texts.join("\n\n---\n\n");
        console.log("[RAG] got chunks:", texts.length);
        return ragContext;
      },
    ),
  },
}).createMachine({
  context: ({ spawn }) => ({
    // TODO L1-20: 初始 context
    // Lab 1 原来是 spawn(speechstate, { input: settings })。Lab 3 VG-2 换成 spawn(furstate)。
    // 上面的 settings 只给 SpeechState；换成 furstate 之后没人读它。没说话的超时在 furstate TODO 4，no_speech_timeout: 8。
    // ragContext 先是 ""。messages 第一条是 system，content 要求回复很短。L1-18 会把这条当成 baseSystem。
    // spstRef: spawn(speechstate, { input: settings }),
    spstRef: spawn(furstate),
    lastResult: null,
    ragContext: "",
    messages: [
      {
        role: "system",
        content:
          "You are a friendly voice assistant. Keep replies very short.",
      },
    ],
  }),
  id: "DM",
  initial: "Prepare",
  states: {
    // TODO L1-21: Prepare
    // entry 发 { type: "PREPARE" }。等到 ASRTTS_READY 才去 WaitToStart。
    // furstate TODO 3 收到 PREPARE 后 sendBack 的就是 ASRTTS_READY。按钮在这之前不能点。
    Prepare: {
      entry: ({ context }) => context.spstRef.send({ type: "PREPARE" }),
      on: { ASRTTS_READY: "WaitToStart" },
    },

    // TODO L1-22: WaitToStart
    // CLICK 时先 appendGreeting（L1-14），target 是 Loop。
    // Loop 的初始状态是 Speaking，所以下一句被念出来的就是刚写入的开场白。
    WaitToStart: {
      on: {
        CLICK: {
          target: "Loop",
          actions: "appendGreeting", // 先写入开场白，再进入循环
        },
      },
    },

    // 主循环：Speaking → Ask → Retrieve → ChatCompletion → Speaking。
    // 再点按钮，或 Ask 里说出口令，去 Paused。见 L1-28。
    Loop: {
      initial: "Speaking",
      // L1-28 的一条入口：对话进行中再点按钮，停掉说和听，去 Paused。
      on: {
        CLICK: {
          target: "#DM.Paused",
          actions: [
            "spst.stop",
            assign(({ context }) => ({
              messages: [
                ...context.messages,
                {
                  role: "assistant" as const,
                  content: "Okay, I'll pause. Click the button when you want to continue.",
                },
              ],
            })),
          ],
        },
      },
      states: {
        // TODO L1-23: Speaking
        // entry 用 spst.speak。utterance 是 messages 最后一条的 content。
        // SPEAK_COMPLETE 去 Ask。furstate TODO 11 把 response.speak.end 翻译成这个事件。
        Speaking: {
          entry: {
            type: "spst.speak",
            params: ({ context }) => ({
              utterance:
                context.messages[context.messages.length - 1].content,
            }),
          },
          on: { SPEAK_COMPLETE: "Ask" },
        },

        // TODO L1-24: Ask
        // entry 发 LISTEN。
        // RECOGNISED 只把 event.value 写入 lastResult，先不追加 messages。
        // ASR_NOINPUT 把 lastResult 写成 null。
        // LISTEN_COMPLETE 再分支：口令去 Paused；lastResult 有字就 appendUserFromSpeech 并去 Retrieve；否则去 NoInput。
        // furstate 没听见时先送 ASR_NOINPUT，再送 LISTEN_COMPLETE，所以走 NoInput 时 lastResult 已经是 null。
        Ask: {
          entry: { type: "spst.listen" },
          on: {
            RECOGNISED: {
              actions: assign(({ event }) => ({
                lastResult: event.value,
              })),
            },
            ASR_NOINPUT: {
              actions: assign({ lastResult: null }),
            },
            LISTEN_COMPLETE: [
              {
                // 语音暂停：stop / pause / goodbye ...
                guard: ({ context }) => {
                  const u = context.lastResult?.[0]?.utterance ?? "";
                  return !!context.lastResult && isStopCommand(u);
                },
                target: "#DM.Paused",
                actions: [
                  "appendUserFromSpeech",
                  "spst.stop",
                  assign(({ context }) => ({
                    messages: [
                      ...context.messages,
                      {
                        role: "assistant" as const,
                        content:
                          "Okay, I'll pause. Click the button when you want to continue.",
                      },
                    ],
                  })),
                ],
              },
              {
                guard: ({ context }) => !!context.lastResult,
                target: "Retrieve",
                actions: "appendUserFromSpeech",
              },
              {
                target: "NoInput",
              },
            ],
          },
        },

        // TODO L1-25: NoInput（VG-1）
        // entry 说 "I didn't catch that. Please say it again."。
        // SPEAK_COMPLETE 回 Ask。这里不检索，也不调 LLM。
        NoInput: {
          entry: {
            type: "spst.speak",
            params: {
              utterance: "I didn't catch that. Please say it again.",
            },
          },
          on: { SPEAK_COMPLETE: "Ask" },
        },

        // TODO L1-26: Retrieve
        // invoke L1-19。input.query 用 lastResult[0].utterance，没有就用空字符串。
        // onDone 把 event.output 写入 ragContext，去 ChatCompletion。
        // onError 把 ragContext 写成 ""，仍然去 ChatCompletion，避免卡在检索。
        Retrieve: {
          invoke: {
            src: "retrieve",
            input: ({ context }) => ({
              query: context.lastResult?.[0]?.utterance ?? "",
            }),
            onDone: {
              target: "ChatCompletion",
              actions: assign(({ event }) => ({
                ragContext: (event as { output: string }).output,
              })),
            },
            onError: {
              target: "ChatCompletion",
              actions: assign({ ragContext: "" }),
            },
          },
        },

        // TODO L1-27: ChatCompletion
        // invoke L1-17。input 带上 messages 和 ragContext。
        // onDone 执行 L1-16，回到 Speaking。
        // onError 追加一条 assistant："Sorry, I had a problem answering."，也回到 Speaking。
        ChatCompletion: {
          invoke: {
            src: "chatCompletion",
            input: ({ context }) => ({
              messages: context.messages,
              ragContext: context.ragContext,
            }),
            onDone: {
              target: "Speaking",
              actions: "appendAssistantFromLLM",
            },
            onError: {
              target: "Speaking",
              actions: assign(({ context }) => ({
                messages: [
                  ...context.messages,
                  {
                    role: "assistant" as const,
                    content: "Sorry, I had a problem answering.",
                  },
                ],
              })),
            },
          },
        },
      },
    },

    // TODO L1-28: Paused
    // 进来的两条路：Loop 里再点按钮，或 Ask 里说了 L1-12 的口令。两条路都先 spst.stop，再追加一句暂停提示。
    // Announce 把 messages 最后一条念出来，SPEAK_COMPLETE 去 Idle。
    // Idle 再收到 CLICK：追加 "I'm listening again."，回到 Loop.Speaking，说完后继续 Ask。
    Paused: {
      initial: "Announce",
      states: {
        Announce: {
          entry: {
            type: "spst.speak",
            params: ({ context }) => ({
              utterance:
                context.messages[context.messages.length - 1].content,
            }),
          },
          on: { SPEAK_COMPLETE: "Idle" },
        },
        Idle: {
          on: {
            CLICK: {
              // 先说 “I'm listening again”，再说完后进 Ask
              target: "#DM.Loop.Speaking",
              actions: assign(({ context }) => ({
                messages: [
                  ...context.messages,
                  {
                    role: "assistant" as const,
                    content: "I'm listening again.",
                  },
                ],
              })),
            },
          },
        },
      },
    },
  },
});

const dmActor = createActor(dmMachine, {}).start();

dmActor.subscribe((state) => {
  // 看这里：浏览器 Console（不是下面跑 vite 的终端）
  console.log(">>> state:", JSON.stringify(state.value));
  console.log(">>> messages:", state.context.messages);
  console.log(">>> ragContext length:", state.context.ragContext?.length ?? 0);
  console.log(">>> lastResult:", state.context.lastResult);
});

export function setupButton(element: HTMLButtonElement) {
  element.addEventListener("click", () => {
    dmActor.send({ type: "CLICK" });
  });
  dmActor.subscribe((snapshot) => {
    const value = snapshot.value;
    const view = typeof value === "string" ? value : JSON.stringify(value);
    let hint = "";
    if (value === "WaitToStart") hint = " (click to start)";
    else if (typeof value === "object" && value && "Paused" in value)
      hint = " (click to resume)";
    else if (typeof value === "object" && value && "Loop" in value)
      hint = " (click to pause)";
    element.innerHTML = `${view}${hint}`;
  });
}
