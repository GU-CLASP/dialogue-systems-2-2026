// Lab 3 VG-1。用 Furhat 当 SISU 的嘴和耳朵。按 L3-7 到 L3-12 读。
// Part A 的演示在 src/main.ts。两份不要同时跑，都会占同一个 Furhat。
// 用 SISU 那一份 XState。furhat 目录里另有一份，两份混用时这段机器对不上。
import { setup, createActor, fromPromise, sendTo, assign } from "../../sisu/node_modules/xstate";
import { dme } from "../../sisu/src/dme";
import { nlg, nluMapping } from "../../sisu/src/nlug";
import { initialIS } from "../../sisu/src/is";
import type { Move } from "../../sisu/src/types";

const FURHATURI = "127.0.0.1:54321";

// 下面五个函数和 main.ts 的 L3-2、L3-3、L3-4 是同一组 Remote API。
// 不从 main.ts 导入：那个文件一加载就会启动另一段对话。
async function fhSay(text: string) {
  const encText = encodeURIComponent(text);
  return fetch(`http://${FURHATURI}/furhat/say?text=${encText}&blocking=true`, {
    method: "POST",
    headers: { accept: "application/json" },
  });
}

async function fhListen() {
  return fetch(`http://${FURHATURI}/furhat/listen`, {
    method: "GET",
    headers: { accept: "application/json" },
  })
    .then((response) => response.body)
    .then((body) => body!.getReader().read())
    .then((reader) => reader.value)
    .then((value) => JSON.parse(new TextDecoder().decode(value)).message);
}

async function fhAttendClosest() {
  return fetch(`http://${FURHATURI}/furhat/attend?user=CLOSEST`, {
    method: "POST",
    headers: { accept: "application/json" },
  });
}

async function fhUsers() {
  const response = await fetch(`http://${FURHATURI}/furhat/users`);
  return response.json();
}

async function fhLed(red: number, green: number, blue: number) {
  return fetch(
    `http://${FURHATURI}/furhat/led?red=${red}&green=${green}&blue=${blue}`,
    { method: "POST", headers: { accept: "application/json" } },
  );
}

// 小写，去掉 ? . ! , '，再把连续空白收成一个空格。听懂表里的键带问号，麦克风结果常常不带。
function normalize(text: string) {
  return text
    .toLowerCase()
    .replace(/[?.!,']/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

// TODO L3-7: 麦克风里的一句变成 SISU 的 moves
// 先 toLowerCase 再 trim。是 silence、failed、interrupted 或空字符串，返回 [{ type: "icm", content: "con*neg" }]。
// 这就是 Lab 2 的 L2-21。SISU 会说 Are you there?。
// 否则用 normalize 和 nluMapping 的每个键比。对上就返回那条 moves。
// 都对不上返回 []。Lab 2 的 L2-18 看到空数组会道歉。
function movesFor(heard: string): Move[] {
  const raw = heard.toLowerCase().trim();
  if (
    raw === "silence" ||
    raw === "failed" ||
    raw === "interrupted" ||
    raw === ""
  ) {
    return [{ type: "icm", content: "con*neg" }];
  }
  const heardKey = normalize(raw);
  for (const [utterance, moves] of Object.entries(nluMapping)) {
    if (normalize(utterance) === heardKey) return moves;
  }
  return [];
}

// TODO L3-8: 两台机器同时跑
// type: "parallel"。DME invoke sisu 的 dme，id 是 "dmeID"。
// input 给 { parentRef: self, is: initialIS() }。parentRef 让对话机能把 NEXT_MOVES 送回这台机器。
// Loop 从 Idle 开始，负责说和听。context.line 先是 ""。
const machine = setup({
  actors: { dme },
  types: {} as {
    context: { line: string };
    // Idle 只处理这一种事件，所以这里必须带上 value。
    events: { type: "NEXT_MOVES"; value: Move[] };
  },
}).createMachine({
  context: { line: "" },
  type: "parallel",
  states: {
    // L3-8：invoke 的 id 是 dmeID，后面的 sendTo 用这个名字。
    DME: {
      invoke: {
        src: "dme",
        id: "dmeID",
        input: ({ self }) => ({ parentRef: self, is: initialIS() }),
      },
    },

    Loop: {
      initial: "Idle",
      states: {
        // TODO L3-9: Idle 接到下一句
        // 只处理 NEXT_MOVES。events 类型里要带上 value: Move[]，否则后面 event.value 对不上。
        // sendTo("dmeID") 一条 SAYS，speaker: "sys"，moves 是 event.value。DME 才知道自己刚刚问过什么。
        // 同时 assign line = nlg(event.value)，去 Speak。
        Idle: {
          on: {
            NEXT_MOVES: {
              target: "Speak",
              actions: [
                sendTo("dmeID", ({ event }) => ({
                  type: "SAYS",
                  value: { speaker: "sys", moves: event.value },
                })),
                assign({ line: ({ event }) => nlg(event.value) }),
              ],
            },
          },
        },

        // TODO L3-10: 红灯，把 line 说完
        // fromPromise 的 input 类型是 { line: string }。invoke 的 input 返回 { line: context.line }。
        // 先 fhLed(255, 0, 0)，再 fhSay(input.line)。onDone 去 Listen。onError 去 Fail。
        Speak: {
          invoke: {
            src: fromPromise(async ({ input }: { input: { line: string } }) => {
              console.log("Furhat says:", input.line);
              await fhLed(255, 0, 0);
              await fhSay(input.line);
            }),
            input: ({ context }) => ({ line: context.line }),
            onDone: "Listen",
            onError: {
              target: "Fail",
              actions: ({ event }) => console.error(event),
            },
          },
        },

        // TODO L3-11: 关灯听用户，再把结果送回 DME
        // 先 fhLed(0, 0, 0)，再 fhListen()。
        // onDone：heard = String(event.output ?? "")，sendTo("dmeID") 一条 SAYS。
        // speaker: "usr"，moves: movesFor(heard)。然后回 Idle，等下一句 NEXT_MOVES。
        Listen: {
          invoke: {
            src: fromPromise(async () => {
              await fhLed(0, 0, 0);
              return fhListen();
            }),
            onDone: {
              target: "Idle",
              actions: sendTo("dmeID", ({ event }) => {
                const heard = String(event.output ?? "");
                console.log("User said:", heard);
                return {
                  type: "SAYS",
                  value: { speaker: "usr", moves: movesFor(heard) },
                };
              }),
            },
            onError: {
              target: "Fail",
              actions: ({ event }) => console.error(event),
            },
          },
        },

        // Speak 和 Listen 的 onError 停在这里，并把 event 打出来。
        Fail: {},
      },
    },
  },
});

// TODO L3-12: 先看向用户，再启动
// 文件最外层不能写 await，所以包进 main。
// 先 fhUsers() 打出来，再 fhAttendClosest()，然后 createActor(machine).start()。
// 看人用的是 L3-3 那两个请求。对话从 DME 的问候开始，不是 main.ts 里问名字的那一段。
async function main() {
  const users = await fhUsers();
  console.log(users);
  await fhAttendClosest();
  createActor(machine).start();
}

main();
