// Lab 3 VG-1. Furhat is SISU's mouth and ears. Read L3-7 through L3-12.
// The Part A demo is in src/main.ts. Do not run both at once; they both take the same Furhat.
// Use the SISU copy of XState. The furhat directory has another copy, and mixing them makes this machine not line up.
import { setup, createActor, fromPromise, sendTo, assign } from "../../sisu/node_modules/xstate";
import { dme } from "../../sisu/src/dme";
import { nlg, nluMapping } from "../../sisu/src/nlug";
import { initialIS } from "../../sisu/src/is";
import type { Move } from "../../sisu/src/types";

const FURHATURI = "127.0.0.1:54321";

// The five functions below are the same Remote API calls as L3-2, L3-3, and L3-4 in main.ts.
// Do not import them from main.ts: loading that file starts another dialogue.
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

// Lowercase, strip ? . ! , ', and collapse runs of whitespace into one space.
// Keys in the understanding table include question marks; microphone results often do not.
function normalize(text: string) {
  return text
    .toLowerCase()
    .replace(/[?.!,']/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

// TODO L3-7: turn one microphone utterance into SISU moves
// toLowerCase, then trim. silence, failed, interrupted, or an empty string
// returns [{ type: "icm", content: "con*neg" }].
// That is Lab 2's L2-21. SISU says "Are you there?".
// Otherwise compare normalize() with each key of nluMapping. A match returns those moves.
// If nothing matches, return []. Lab 2's L2-18 apologizes when it sees an empty array.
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

// TODO L3-8: run both machines at once
// type: "parallel". DME invokes SISU's dme, with id "dmeID".
// input is { parentRef: self, is: initialIS() }. parentRef lets the dialogue machine send NEXT_MOVES back to this machine.
// Loop starts at Idle and handles speaking and listening. context.line starts as "".
const machine = setup({
  actors: { dme },
  types: {} as {
    context: { line: string };
    // Idle only handles this one event, so value has to be included here.
    events: { type: "NEXT_MOVES"; value: Move[] };
  },
}).createMachine({
  context: { line: "" },
  type: "parallel",
  states: {
    // L3-8: the invoke id is dmeID. Later sendTo calls use this name.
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
        // TODO L3-9: Idle receives the next utterance
        // Handle only NEXT_MOVES. The events type must include value: Move[], or event.value will not match later.
        // sendTo("dmeID") a SAYS with speaker: "sys" and moves: event.value. Only then does the DME know what it just asked.
        // At the same time assign line = nlg(event.value), then go to Speak.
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

        // TODO L3-10: red light, say line to the end
        // The fromPromise input type is { line: string }. The invoke input returns { line: context.line }.
        // First fhLed(255, 0, 0), then fhSay(input.line). onDone goes to Listen. onError goes to Fail.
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

        // TODO L3-11: lights off, listen to the user, then send the result back to the DME
        // First fhLed(0, 0, 0), then fhListen().
        // onDone: heard = String(event.output ?? ""), sendTo("dmeID") a SAYS.
        // speaker: "usr", moves: movesFor(heard). Then return to Idle and wait for the next NEXT_MOVES.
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

        // Speak and Listen onError stop here and log the event.
        Fail: {},
      },
    },
  },
});

// TODO L3-12: look at the user, then start
// The top level of the file cannot use await, so this is wrapped in main.
// First log fhUsers(), then fhAttendClosest(), then createActor(machine).start().
// Looking at the user uses the two L3-3 requests. The dialogue starts with the DME's greeting, not the name-asking dialogue in main.ts.
async function main() {
  const users = await fhUsers();
  console.log(users);
  await fhAttendClosest();
  createActor(machine).start();
}

main();
