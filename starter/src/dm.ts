// Lab 1 dialogue. Read this file from L1-10 through L1-28, top to bottom. Types are L1-1 and L1-2; building the database is L1-3 through L1-9.
import { assign, createActor, fromPromise, setup } from "xstate";
import { Settings, speechstate } from "speechstate";
import { KEY, REGION, TOKEN_ENDPOINT } from "./credentials";
import { DMContext, DMEvents } from "./types";
import OpenAI from "openai";
import { QdrantClient } from "@qdrant/js-client-rest";
import { furstate } from "./furstate/main.ts";

const qdrant = new QdrantClient({ host: "localhost", port: 6333 });
const RAG_COLLECTION = "gu_support_all"; // Same name used when building the database in L1-6 and L1-8

// TODO L1-10: connect to Ollama
// baseURL is http://localhost:11434/v1/, and apiKey can be "ollama". dangerouslyAllowBrowser: true, because this runs in the page.
// Both chat.completions and embeddings go through this client. The model is the same Ollama used to build the database in L1-3.
const openai = new OpenAI({
  baseURL: "http://localhost:11434/v1/",
  apiKey: "ollama",
  dangerouslyAllowBrowser: true,
});

// TODO L1-11: turn the question into a vector
// Same parameters as L1-3 in rag/src/main.ts: model "qwen3-embedding", dimensions: 384.
// retrieve uses the returned array for qdrant.query. The dimension must match the collection size.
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

// TODO L1-12: pause commands
// Lowercase, then trim. The whole utterance is stop, pause, goodbye, good bye, or exit, or it contains "stop listening" or "that's all".
// The first guard on Ask's LISTEN_COMPLETE uses this. A match goes to Paused, with no retrieval and no LLM call.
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
    // TODO L1-13: speak, listen, stop
    // spst.speak sends { type: "SPEAK", value: { utterance } }.
    // spst.listen sends { type: "LISTEN" }.
    // spst.stop below sends { type: "STOP" }.
    // In Lab 1, spstRef is SpeechState. After Lab 3 switches it to furstate, these three event names stay the same; furstate TODO 2C, 4, and 5 actually send them.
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

    // TODO L1-14: write the greeting into messages
    // assign appends { role: "assistant", content: "Hi! I'm Altlas. How can I help you?" }.
    // WaitToStart's CLICK calls it. Speaking reads the last message, so the next state says this line.
    appendGreeting: assign(({ context }) => ({
      messages: [
        ...context.messages,
        { role: "assistant" as const, content: "Hi! I'm Altlas. How can I help you?" },
      ],
    })),

    // TODO L1-15: write the user's utterance into messages
    // The text is context.lastResult?.[0]?.utterance, or an empty string if there is none.
    // role is "user". Ask calls this on the way to Retrieve or Paused, so the LLM can see every previous turn.
    appendUserFromSpeech: assign(({ context }) => {
      const utterance = context.lastResult?.[0]?.utterance ?? "";
      return {
        messages: [
          ...context.messages,
          { role: "user" as const, content: utterance },
        ],
      };
    }),

    // TODO L1-16: write the LLM reply into messages
    // event.output is the { role: "assistant", content } returned by chatCompletion.
    // ChatCompletion's onDone calls this, then returns to Speaking, which reads the new line aloud.
    appendAssistantFromLLM: assign(({ context, event }) => {
      const message = (
        event as { output: { role: "assistant"; content: string } }
      ).output;
      return {
        messages: [...context.messages, message],
      };
    }),

    // STOP from L1-13. Called when pausing. furstate TODO 5 then sends listen.stop and speak.stop one after the other.
    "spst.stop": ({ context }) =>
      context.spstRef.send({ type: "STOP" }),
  },
  actors: {
    // TODO L1-17: chatCompletion
    // fromPromise. input is { messages, ragContext }.
    // Do the L1-18 augmentation below, then openai.chat.completions.create with model: "llama3.2".
    // return { role: "assistant", content }. That object is event.output in L1-16.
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

        // TODO L1-18: fold the retrieval results into the system message
        // history drops the original system message and keeps only user and assistant.
        // augmentedSystem = the original system + "use the documents below, say you don't know if they don't contain the answer, keep the reply short" + RELEVANT DOCUMENTS.
        // When ragContext is empty, the documents section is "(no documents retrieved)".
        // The first messagesForLLM entry is this new system message, followed by history.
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
    // input.query is the utterance the user just said. First embed from L1-11, then qdrant.query.
    // The collection is gu_support_all. with_payload: true, limit: 5, the same default count as L1-9.
    // Take payload.text from each point and join them with "\n\n---\n\n". ChatCompletion puts that string in ragContext.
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
    // TODO L1-20: initial context
    // Lab 1 used spawn(speechstate, { input: settings }). Lab 3 VG-2 uses spawn(furstate).
    // settings above is only for SpeechState; after the switch to furstate, nothing reads it. The no-speech timeout is in furstate TODO 4, no_speech_timeout: 8.
    // ragContext starts as "". The first messages entry is a system message asking for very short replies. L1-18 uses it as baseSystem.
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
    // entry sends { type: "PREPARE" }. Wait for ASRTTS_READY before WaitToStart.
    // furstate TODO 3 sendBack's ASRTTS_READY after it receives PREPARE. The button cannot be clicked before that.
    Prepare: {
      entry: ({ context }) => context.spstRef.send({ type: "PREPARE" }),
      on: { ASRTTS_READY: "WaitToStart" },
    },

    // TODO L1-22: WaitToStart
    // On CLICK, first appendGreeting (L1-14), target is Loop.
    // Loop's initial state is Speaking, so the next line spoken is the greeting just written.
    WaitToStart: {
      on: {
        CLICK: {
          target: "Loop",
          actions: "appendGreeting", // Write the greeting first, then enter the loop
        },
      },
    },

    // Main loop: Speaking → Ask → Retrieve → ChatCompletion → Speaking.
    // Click the button again, or say a stop command in Ask, to go to Paused. See L1-28.
    Loop: {
      initial: "Speaking",
      // One way into L1-28: click the button again during the dialogue, stop speaking and listening, go to Paused.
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
        // entry uses spst.speak. utterance is the content of the last message.
        // SPEAK_COMPLETE goes to Ask. furstate TODO 11 translates response.speak.end into this event.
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
        // entry sends LISTEN.
        // RECOGNISED only writes event.value into lastResult; it does not append to messages yet.
        // ASR_NOINPUT sets lastResult to null.
        // LISTEN_COMPLETE then branches: a stop command goes to Paused; if lastResult has text, appendUserFromSpeech and go to Retrieve; otherwise go to NoInput.
        // When furstate hears nothing, it sends ASR_NOINPUT first and then LISTEN_COMPLETE, so lastResult is already null on the way to NoInput.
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
                // Voice pause: stop / pause / goodbye ...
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

        // TODO L1-25: NoInput (VG-1)
        // entry says "I didn't catch that. Please say it again.".
        // SPEAK_COMPLETE returns to Ask. No retrieval and no LLM call here.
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
        // invoke L1-19. input.query uses lastResult[0].utterance, or an empty string if there is none.
        // onDone writes event.output into ragContext and goes to ChatCompletion.
        // onError sets ragContext to "" and still goes to ChatCompletion, so a failed retrieval does not get stuck.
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
        // invoke L1-17. input includes messages and ragContext.
        // onDone runs L1-16 and returns to Speaking.
        // onError appends an assistant message "Sorry, I had a problem answering." and also returns to Speaking.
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
    // Two ways in: click the button again inside Loop, or say an L1-12 stop command in Ask. Both call spst.stop first, then append a pause notice.
    // Announce reads the last message aloud. SPEAK_COMPLETE goes to Idle.
    // Idle on another CLICK: append "I'm listening again.", return to Loop.Speaking, and continue to Ask after that line is spoken.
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
              // Say "I'm listening again" first, then enter Ask after it has been spoken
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
  // Look here: the browser console (not the terminal running vite below)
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
