// Lab 3 Part A。本文件按 L3-1 到 L3-6 从上往下读。演示时机器人实际走的顺序写在 L3-6。
import { setup, createActor, fromPromise, assign } from "xstate";

const FURHATURI = "127.0.0.1:54321";

async function fhVoice(name: string) {
  const myHeaders = new Headers();
  myHeaders.append("accept", "application/json");
  const encName = encodeURIComponent(name);
  return fetch(`http://${FURHATURI}/furhat/voice?name=${encName}`, {
    method: "POST",
    headers: myHeaders,
    body: "",
  });
}

async function fhSay(text: string) {
  const myHeaders = new Headers();
  myHeaders.append("accept", "application/json");
  const encText = encodeURIComponent(text);
  return fetch(`http://${FURHATURI}/furhat/say?text=${encText}&blocking=true`, {
    method: "POST",
    headers: myHeaders,
    body: "",
  });
}

// TODO L3-1: 一个新的手势
// POST /furhat/gesture?blocking=false，body 是一个 Gesture。
// name: "newGesture"，class: "furhatos.gestures.Gesture"。
// frames：0.2 秒 LOOK_UP: 1、BROW_UP_LEFT: 0.6、BROW_UP_RIGHT: 0.6；
// 0.8 秒 LOOK_DOWN: 0.5、NECK_ROLL: 15；1.3 秒 reset: true。三段都 persist: true。
// L3-6 的 Roll 状态调用它，发生在问候之前。
async function newGesture() {
  const myHeaders = new Headers();
  myHeaders.append("accept", "application/json");
  return fetch(`http://${FURHATURI}/furhat/gesture?blocking=false`, {
    method: "POST",
    headers: myHeaders,
    body: JSON.stringify({
      name: "newGesture",
      frames: [
        {
          time: [0.2], //ADD THE TIME FRAME OF YOUR LIKING
          persist: true,
          params: {
            //ADD PARAMETERS HERE IN ORDER TO CREATE A GESTURE
            LOOK_UP: 1, BROW_UP_LEFT: 0.6, BROW_UP_RIGHT: 0.6
          },
        },
        {
          time: [0.8], //ADD TIME FRAME IN WHICH YOUR GESTURE RESETS
          persist: true,
          params: {
            LOOK_DOWN: 0.5, NECK_ROLL: 15
          },
        },
        {
          time: [1.3],
          persist: true,
          params: { reset: true },
        },
        //ADD MORE TIME FRAMES IF YOUR GESTURE REQUIRES THEM
      ],
      class: "furhatos.gestures.Gesture",
    }),
  });
}

async function fhGesture(text: string) {
  const myHeaders = new Headers();
  myHeaders.append("accept", "application/json");
  return fetch(
    `http://${FURHATURI}/furhat/gesture?name=${text}&blocking=true`,
    {
      method: "POST",
      headers: myHeaders,
      body: "",
    },
  );
}

// TODO L3-2: 听一句
// GET /furhat/listen。把 body 读完，JSON.parse 之后取 .message。
// 没听见时 message 会是 SILENCE、FAILED、INTERRUPTED 或空字符串。Echo 和 Anger 都要认这几个值。
async function fhListen() {
  const myHeaders = new Headers();
  myHeaders.append("accept", "application/json");
  return fetch(`http://${FURHATURI}/furhat/listen`, {
    method: "GET",
    headers: myHeaders,
  })
    .then((response) => response.body)
    .then((body) => body.getReader().read())
    .then((reader) => reader.value)
    .then((value) => JSON.parse(new TextDecoder().decode(value)).message);
}

// TODO L3-3: 看向最近的用户
// 先 GET /furhat/users，把结果打出来。
// 再 POST /furhat/attend?user=CLOSEST。
// L3-6 的第一站 Attend 做的就是这两下。虚拟 Furhat 要先开着，并且 Remote API 已启动。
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

// TODO L3-4: 用灯区分说和听
// POST /furhat/led?red=&green=&blue=。
// 说话前 fhLed(255, 0, 0)。开始听之前 fhLed(0, 0, 0)。
// Greet、Echo 走红灯，Listen 走关灯。
async function fhLed(red: number, green: number, blue: number) {
  return fetch(
    `http://${FURHATURI}/furhat/led?red=${red}&green=${green}&blue=${blue}`,
    { method: "POST", headers: { accept: "application/json" } },
  );
}

// TODO L3-5: 带声音的手势
// 先 POST /furhat/gesture?name=ExpressAnger&blocking=false，手势不用等它结束。
// 听见的名字去掉空白。是 SILENCE、FAILED、INTERRUPTED 或空字符串，就说 "I am angry. You never told me your name."。
// 否则说 `${heard}! Have you heard the story?!`，用 fhSay，blocking=true。
async function fhAngerWithSound(name: string) {
  await fetch(`http://${FURHATURI}/furhat/gesture?name=ExpressAnger&blocking=false`, {
    method: "POST",
    headers: { accept: "application/json" },
  });
  const heard = name.trim();
  const missed =
    heard === "SILENCE" ||
    heard === "FAILED" ||
    heard === "INTERRUPTED" ||
    heard === "";
  const line = missed
    ? "I am angry. You never told me your name."
    : `${heard}! Have you heard the story?!`;
  return fhSay(line);
}

// TODO L3-6: 把上面几步串成一段短对话
// context.lastUtterance 先是 ""。Listen 的 onDone 把 event.output 写进去。Echo 和 AngerSound 的 input 都读它。
// 状态顺序：Start 等 1 秒 → Attend（L3-3）→ Roll（L3-1）→ Greet（红灯，问名字）→ Listen（关灯，L3-2）
// → Echo（红灯；没听见就重问名字，听见了就说 You said ...）→ AngerSound（L3-5）→ Done。
// 任一步 onError 去 Fail，并把 event 打出来。
const dmMachine = setup({
  types: {
    context: {} as { lastUtterance: string },
  },
  actors: {
    fhVoice: fromPromise<any, null>(async () => {
      return fhVoice("en-US-EchoMultilingualNeural");
    }),
    fhAttend: fromPromise<any, null>(async () => {
      const users = await fhUsers();
      console.log(users);
      return fhAttendClosest();
    }),
    fhHello: fromPromise<any, null>(async () => {
      await fhLed(255, 0, 0);
      return fhSay("Hi. What is your name?");
    }),
    fhL: fromPromise<any, null>(async () => {
      await fhLed(0, 0, 0);
     return fhListen();
   }),
    fhEcho: fromPromise<any, string>(async ({ input }) => {
      await fhLed(255, 0, 0)
      const heard = String(input ?? "");
      if (
        heard === "SILENCE" ||
        heard === "FAILED" ||
        heard === "INTERRUPTED" ||
        heard === ""
      ) {
        return fhSay("I did not hear you. What is your name?");
      }
      return fhSay(`You said ${heard}`);
    }),
    fhRoll: fromPromise<any, null>(async () => {
      return newGesture();
    }),
    fhAnger: fromPromise<any, string>(async ({ input }) => {
      return fhAngerWithSound(String(input ?? ""));
    }),
  },
}).createMachine({
  id: "root",
  context: { lastUtterance: "" },
  initial: "Start",
  states: {
    Start: { after: { 1000: "Attend" } },
    Attend: {
      invoke: {
        src: "fhAttend",
        onDone: "Roll",
        onError: { target: "Fail", actions: ({ event }) => console.error(event)},
      },
    },
    Greet: {
      invoke: {
        src: "fhHello",
        onDone: "Listen",
        onError: { target: "Fail", actions: ({ event }) => console.error(event) },
      },
    },
    Listen: {
      invoke: {
        src: "fhL",
        onDone: {
          target: "Echo",
          actions: assign({
            lastUtterance: ({ event }) => String(event.output ?? ""),
          }),
        },
        onError: { target: "Fail", actions: ({ event }) => console.error(event) },
      },
    },
    Echo: {
      invoke: {
        src: "fhEcho",
        input: ({ context }) => context.lastUtterance,
        onDone: "AngerSound",
        onError: { target: "Fail", actions: ({ event }) => console.error(event)},
      },
    },
    Roll: {
      invoke: {
        src: "fhRoll",
        onDone: "Greet",
        onError: { target: "Fail", actions: ({ event }) => console.error(event)},
      },
    },
    AngerSound: {
      invoke: {
        src: "fhAnger",
        input: ({ context }) => context.lastUtterance,
        onDone: "Done",
        onError: { target: "Fail", actions: ({ event }) => console.error(event)},
      },
    },
    Done: {},
    Fail: {},
  },
}); 

const actor = createActor(dmMachine).start();
console.log(actor.getSnapshot().value);

actor.subscribe((snapshot) => {
  console.log(snapshot.value);
});

