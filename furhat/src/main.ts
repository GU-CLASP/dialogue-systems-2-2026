// Lab 3 Part A. Read this file from L3-1 through L3-6. The order the robot actually follows during the demo is written in L3-6.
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

// TODO L3-1: a new gesture
// POST /furhat/gesture?blocking=false. The body is a Gesture.
// name: "newGesture", class: "furhatos.gestures.Gesture".
// frames: at 0.2s LOOK_UP: 1, BROW_UP_LEFT: 0.6, BROW_UP_RIGHT: 0.6;
// at 0.8s LOOK_DOWN: 0.5, NECK_ROLL: 15; at 1.3s reset: true. All three have persist: true.
// The Roll state in L3-6 calls this, before the greeting.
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

// TODO L3-2: listen to one utterance
// GET /furhat/listen. Read the body, JSON.parse it, and take .message.
// When nothing is heard, message is SILENCE, FAILED, INTERRUPTED, or an empty string. Echo and Anger both treat those values as a miss.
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

// TODO L3-3: look at the closest user
// First GET /furhat/users and print the result.
// Then POST /furhat/attend?user=CLOSEST.
// Attend, the first stop in L3-6, does exactly these two calls. Virtual Furhat must already be running, with the Remote API started.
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

// TODO L3-4: use the LED to distinguish speaking from listening
// POST /furhat/led?red=&green=&blue=.
// Call fhLed(255, 0, 0) before speaking. Call fhLed(0, 0, 0) before listening.
// Greet and Echo turn the light red. Listen turns it off.
async function fhLed(red: number, green: number, blue: number) {
  return fetch(
    `http://${FURHATURI}/furhat/led?red=${red}&green=${green}&blue=${blue}`,
    { method: "POST", headers: { accept: "application/json" } },
  );
}

// TODO L3-5: a gesture with sound
// First POST /furhat/gesture?name=ExpressAnger&blocking=false. Do not wait for the gesture to finish.
// Trim the heard name. If it is SILENCE, FAILED, INTERRUPTED, or an empty string, say "I am angry. You never told me your name."
// Otherwise say `${heard}! Have you heard the story?!` through fhSay, with blocking=true.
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

// TODO L3-6: chain the steps above into a short dialogue
// context.lastUtterance starts as "". Listen's onDone stores event.output there. Echo and AngerSound both read it as their input.
// State order: Start waits 1 second, then Attend (L3-3), Roll (L3-1), Greet (red light, ask for the name), Listen (light off, L3-2),
// Echo (red light; ask for the name again if nothing was heard, otherwise say You said ...), AngerSound (L3-5), Done.
// Any onError goes to Fail and prints the event.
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

