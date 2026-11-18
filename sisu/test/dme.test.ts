// Lab 2 的测试。先读 L2-1，再按 L2-2 到 L2-8 看每段对话。实现从 src/is.ts 的 L2-9 开始。
import { setup, createActor, sendTo, assign, waitFor } from "xstate";
import { describe, expect, test } from "vitest";
import { DMEContext, DMEEvent, NextMovesEvent } from "../src/types";
import { dme } from "../src/dme";
import { nlu, nlg } from "../src/nlug";
import { initialIS } from "../src/is";

interface Turn {
  speaker: string;
  message: string;
}

interface TestContext extends DMEContext {
  dialogue: Turn[];
}

describe("DME tests", () => {
  const machine = setup({
    actors: {
      dme: dme,
    },
    actions: {
      notify: assign(
        ({ context }, params: { speaker: string; message: string }) => {
          return { dialogue: [...context.dialogue, params] };
        }
      ),
    },
    types: {} as {
      context: TestContext;
      events: DMEEvent | { type: "INPUT"; value: string };
    },
  }).createMachine({
    context: {
      dialogue: [],
      parentRef: null,
      is: initialIS(),
    },
    initial: "DME",
    type: "parallel",
    states: {
      TestInterface: {
        on: {
          INPUT: {
            actions: [
              {
                type: "notify",
                params: ({ event }) => ({
                  speaker: "usr",
                  message: event.value,
                }),
              },
              sendTo(
                "dmeTestID",
                ({ event }) => ({
                  type: "SAYS",
                  value: {
                    speaker: "usr",
                    // TODO L2-1: 测试里的沉默
                    // 用户那句是 "(silence)" 时，不要走 nlu()。
                    // 直接送 { type: "icm", content: "con*neg" }。这就是 L2-21 要接住的 move。
                    // 其它句子仍用 nlu(event.value)。听不懂时 nlu 返回 []，L2-18 会道歉。
                    moves: 
                      event.value === "(silence)" 
                      ? [{type: "icm", content: "con*neg"}]
                      : nlu(event.value),
                  },
                }),
                { delay: 1000 }
              ),
            ],
          },
          NEXT_MOVES: {
            actions: [
              sendTo(
                "dmeTestID",
                ({ event }) => ({
                  type: "SAYS",
                  value: {
                    speaker: "sys",
                    moves: (event as NextMovesEvent).value,
                  },
                }),
                { delay: 1000 }
              ),
              {
                type: "notify",
                params: ({ event }: any) => ({
                  speaker: "sys",
                  message: nlg(event.value),
                }),
                delay: 2000,
              },
            ],
          },
        },
      },
      DME: {
        invoke: {
          src: "dme",
          id: "dmeTestID",
          input: ({ context, self }) => {
            return {
              parentRef: self,
              latest_moves: context.latest_moves,
              latest_speaker: context.latest_speaker,
              is: context.is,
            };
          },
        },
      },
    },
  });

  const runTest = (turns: Turn[]) => {
    let expectedSoFar: Turn[] = [];
    const actor = createActor(machine).start();
    test.each(turns)("$speaker> $message", async (turn) => {
      expectedSoFar.push(turn);
      if (turn.speaker === "usr") {
        console.info("user input: ", turn.message);
        actor.send({ type: "INPUT", value: turn.message });
      }
      const snapshot = await waitFor(
        actor,
        (snapshot) => snapshot.context.dialogue.length === expectedSoFar.length,
        {
          timeout: 1000 /** allowed time to transition to the expected state */,
        }
      );
      expect(snapshot.context.dialogue).toEqual(expectedSoFar);
    });
  };

  describe("system answer from beliefs", () => {
    runTest([
      { speaker: "sys", message: "Hello! You can ask me anything!" },
      { speaker: "usr", message: "What's your favorite food?" },
      { speaker: "sys", message: "Pizza." },
    ]);
  });

  // TODO L2-2: 周五的房间
  // Hello → Where is the lecture? → Which day? → Friday → Which course? → Dialogue Systems 2 → The lecture is in G212.
  // 这组先写成会失败的测试，再改 is.ts 和 nlug.ts。
  describe("room depends on day: Friday", () => {
    runTest([
      { speaker: "sys", message: "Hello! You can ask me anything!" },
      { speaker: "usr", message: "Where is the lecture?" },
      { speaker: "sys", message: "Which day?" },
      { speaker: "usr", message: "Friday" },
      { speaker: "sys", message: "Which course?" },
      { speaker: "usr", message: "Dialogue Systems 2" },
      { speaker: "sys", message: "The lecture is in G212." },
    ]);
  });

  // TODO L2-3: 周四的房间
  // 和 L2-2 同一条路径，Thursday 之后最后一句是 The lecture is in J440.
  describe("room depends on day: Thursday", () => {
    runTest([
      { speaker: "sys", message: "Hello! You can ask me anything!" },
      { speaker: "usr", message: "Where is the lecture?" },
      { speaker: "sys", message: "Which day?" },
      { speaker: "usr", message: "Thursday" },
      { speaker: "sys", message: "Which course?" },
      { speaker: "usr", message: "Dialogue Systems 2" },
      { speaker: "sys", message: "The lecture is in J440." },
    ]);
  });

  // TODO L2-4: 没听懂，再把问题问一遍
  // bla bla 之后是 Sorry, I didn't understand.
  // 已经问过 Which day? 再来一句 bla bla，系统要说 Sorry, I didn't understand. Which day?
  describe("negative understanding", () => {
    runTest([
      { speaker: "sys", message: "Hello! You can ask me anything!" },
      { speaker: "usr", message: "bla bla" },
      { speaker: "sys", message: "Sorry, I didn't understand." },
      { speaker: "usr", message: "Where is the lecture?" },
      { speaker: "sys", message: "Which day?" },
      { speaker: "usr", message: "bla bla" },
      { speaker: "sys", message: "Sorry, I didn't understand. Which day?" },
    ]);
  });
  
  // TODO L2-5: 道歉几次之后仍然能查出 G212
  // 日子、课程两处都先 bla bla，再分别答 Friday 和 Dialogue Systems 2。
  // 最后一句仍是 The lecture is in G212。
  describe("room after repeated questions", () => {
    runTest([
      { speaker: "sys", message: "Hello! You can ask me anything!" },
      { speaker: "usr", message: "bla bla" },
      { speaker: "sys", message: "Sorry, I didn't understand." },
      { speaker: "usr", message: "Where is the lecture?" },
      { speaker: "sys", message: "Which day?" },
      { speaker: "usr", message: "bla bla" },
      { speaker: "sys", message: "Sorry, I didn't understand. Which day?" },
      { speaker: "usr", message: "Friday" },
      { speaker: "sys", message: "Which course?" },
      { speaker: "usr", message: "bla bla" },
      { speaker: "sys", message: "Sorry, I didn't understand. Which course?" },
      { speaker: "usr", message: "Dialogue Systems 2" },
      { speaker: "sys", message: "The lecture is in G212." },
    ]);
  });

  // TODO L2-6: 还没提问就没人说话
  // 问候之后用户说 "(silence)"。系统只回 Are you there?
  describe("negative contact", () => {
    runTest([
      { speaker: "sys", message: "Hello! You can ask me anything!" },
      { speaker: "usr", message: "(silence)" },
      { speaker: "sys", message: "Are you there?" },
    ]);
  });

  // TODO L2-7: 问题还开着时没人说话，然后继续查房间
  // Which day? 之后是 "(silence)"，系统说 Are you there? Which day?
  // 接着 Friday、Dialogue Systems 2，最后 The lecture is in G212.
  describe("contact failure then room", () => {
    runTest([
      { speaker: "sys", message: "Hello! You can ask me anything!" },
      { speaker: "usr", message: "Where is the lecture?" },
      { speaker: "sys", message: "Which day?" },
      { speaker: "usr", message: "(silence)" },
      { speaker: "sys", message: "Are you there? Which day?" },
      { speaker: "usr", message: "Friday" },
      { speaker: "sys", message: "Which course?" },
      { speaker: "usr", message: "Dialogue Systems 2" },
      { speaker: "sys", message: "The lecture is in G212." },
    ]);
  });

  // TODO L2-8: 房间已经说完，再沉默
  // 先走到 The lecture is in G212，然后再 "(silence)"。系统只说 Are you there?
  // 这时 QUD 是空的。L2-19 要让 downdate_qud 直接返回。
  describe("contact failure after the room is known", () => {
    runTest([
      { speaker: "sys", message: "Hello! You can ask me anything!" },
      { speaker: "usr", message: "Where is the lecture?" },
      { speaker: "sys", message: "Which day?" },
      { speaker: "usr", message: "Friday" },
      { speaker: "sys", message: "Which course?" },
      { speaker: "usr", message: "Dialogue Systems 2" },
      { speaker: "sys", message: "The lecture is in G212." },
      { speaker: "usr", message: "(silence)" },
      { speaker: "sys", message: "Are you there?" },
    ]);
  });

});
