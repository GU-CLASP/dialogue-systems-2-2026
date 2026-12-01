
// Lab 3 VG-2. Read this file from TODO 1 through TODO 11. When done, dm.ts's spstRef uses spawn(furstate).
// TODO 1: also import assign and enqueueActions from xstate.
// Why: dm.ts already sends PREPARE before the WebSocket is connected. Remember it in context, then send it once connected.
import { setup, fromCallback, sendTo, sendParent, assign, enqueueActions } from "xstate";
import type { SpeechStateExternalEvent } from "speechstate";
import { FurstateEvent } from "./types";

const callbackLogic = fromCallback(({ sendBack, receive }) => {
  const ws = new WebSocket("ws://127.0.0.1:9000/v1/events");

  // TODO 2A (write this first): a send that does not drop messages.
  // dm.ts sends PREPARE as soon as it starts, and the WebSocket is often not open yet.
  // ws.send before OPEN throws, and the command is lost.
  // Under new WebSocket, add open, heard, pending, and send(data):
  // if already OPEN, ws.send; otherwise push onto pending.
  // heard is unused for now. TODO 4 and TODO 6 use it to tell "heard an utterance" from "listening finished but nobody spoke".
  let open = false;
  let heard = false;
  const pending: string[] = [];

  function send(data: object) {
    const raw = JSON.stringify(data);
    if (open && ws.readyState === WebSocket.OPEN) ws.send(raw);
    else pending.push(raw);
  }

  receive((event: SpeechStateExternalEvent) => {
    console.log("Event received in the callback", event);
    switch (event.type) {
      case "SPEAK":
        // TODO 2C (write after 2B): this branch goes through send, not ws.send directly.
        // send({ type: "request.speak.text", text: event.value.utterance });
        send({ type: "request.speak.text", text: event.value.utterance })
        
        /*
        ws.send(
          JSON.stringify({
            type: "request.speak.text",
            text: event.value.utterance,
          }),
        );
        */
        break;

      // TODO 3: case "PREPARE"
      // Do not send this to Furhat. sendBack({ type: "ASRTTS_READY" }).
      // dm.ts's Prepare state waits for this event; the button stays disabled until it arrives.
      case "PREPARE":
        sendBack({ type: "ASRTTS_READY" });
        break;

      // TODO 4: case "LISTEN"
      // First heard = false, then send() a request.listen.start.
      // Parameters: partial: false, stop_user_end: true, stop_no_speech: true, no_speech_timeout: 8.
      // dm.ts's Ask sends LISTEN, then waits for RECOGNISED or ASR_NOINPUT, and finally LISTEN_COMPLETE.
      case "LISTEN":
        heard = false;
        send({
          type: "request.listen.start",
          partial: false,
          stop_user_end: true,
          stop_no_speech: true,
          no_speech_timeout: 8,
        });
        break;

      // TODO 5: case "STOP"
      // Send request.listen.stop and request.speak.stop one after the other.
      // This is dm.ts's spst.stop while paused: stop whatever is being said, and stop whatever is being heard.
      case "STOP":
        send({type: "request.listen.stop"});
        send({type: "request.speak.stop"});
        break;
    }
  });

  ws.addEventListener("open", (event) => {
    console.log("Connection opened.", event);
    // TODO 2B (write after 2A): flush the queue once connected.
    // open = true;
    // pending.splice(0).forEach((raw) => ws.send(raw));
    // Then sendBack({ type: "WS_CONNECTED" }).
    open = true;
    pending.splice(0).forEach((raw) => ws.send(raw));
    
    sendBack({ type: "WS_CONNECTED" });
  });

  ws.addEventListener("message", (event) => {
    const ev = JSON.parse(event.data);
    console.log("Message from server ", ev);
    // TODO 6: before sendBack(ev), handle the two listen results.
    // response.hear.end and ev.text is non-empty: heard = true.
    // response.listen.end and heard is still false: first sendBack({ type: "ASR_NOINPUT" }).
    // The original ev is still sent with sendBack; the state machine below translates it.
    if (ev.type === "response.hear.end" && ev.text) heard = true;
    if (ev.type === "response.listen.end" && !heard) {
      sendBack({ type: "ASR_NOINPUT" });
    }
    sendBack(ev);
  });

  return () => {
    console.log("Connection closed.");
    ws.close();
  };
});

const furstate = setup({
  actors: { fhCallback: callbackLogic },
  // TODO 7: types also include context: {} as { preparePending: boolean }.
  types: { 
    events: {} as FurstateEvent, 
    context: {} as { preparePending: boolean},
  },

}).createMachine({
  id: "furstate",
  // TODO 7 continued: context: { preparePending: false },
  context: { preparePending: false },

  initial: "Start",
  states: {
    Start: {
      invoke: { id: "furhat", src: "fhCallback" },
      initial: "Connecting",
      states: {
        Connecting: {
          on: {
            WS_CONNECTED: {
              target: "Connected",
              actions: sendParent({ type: "WS_CONNECTED" }),
            },
            // TODO 8: add PREPARE.
            // Only assign({ preparePending: true }). Do not send it into the callback yet.
            // Events that Connecting does not handle are dropped. If PREPARE is dropped, dm.ts stays in Prepare forever.
            PREPARE: {
              actions: assign({ preparePending: true }),
            }
          },
        },
        Connected: {
          // TODO 9: entry uses enqueueActions.
          // When preparePending is true, enqueue(sendTo("furhat", { type: "PREPARE" })),
          // then enqueue(assign({ preparePending: false })).
          entry: enqueueActions(
            ({ context, enqueue }) => {
              if (!context.preparePending) return;
              enqueue(sendTo("furhat", { type: "PREPARE" }));
              enqueue(assign({ preparePending: false }));
            }
          ),
          on: {
            SPEAK: {
              actions: sendTo("furhat", ({ event }) => event),
            },
            // TODO 10: forward PREPARE, LISTEN, and STOP to the callback with id furhat, the same way as SPEAK.
            PREPARE: { actions: sendTo("furhat", ({ event }) => event ) },
            LISTEN: { actions: sendTo("furhat", ({ event }) => event ) },
            STOP: { actions: sendTo("furhat", ({ event }) => event ) },
            ASRTTS_READY: { actions: sendParent({ type: "ASRTTS_READY" }) },
            "response.speak.start": {
              actions: [sendParent({ type: "TTS_STARTED" })],
            },
            "response.speak.end": {
              actions: [sendParent({ type: "SPEAK_COMPLETE" })],
            },
            // TODO 11: translate events coming up from the callback into events dm.ts knows, then hand them over with sendParent.
            // ASRTTS_READY        -> send as-is
            // response.hear.end   -> RECOGNISED, value: [{ utterance: String(event.text ?? "") }]
            // response.listen.end -> LISTEN_COMPLETE
            // ASR_NOINPUT         -> send as-is
            // Keep the order: when nothing was heard, ASR_NOINPUT first, then LISTEN_COMPLETE.
            // dm.ts reads lastResult at the moment of LISTEN_COMPLETE, so it must already be written or cleared.
            "response.hear.end": {
              actions: sendParent(
                ({ event }) => ({
                  type: "RECOGNISED",
                  value: [{ utterance: String(event.text ?? "") }],
                }),
              ),
            },
            "response.listen.end": {
              actions: sendParent({ type: "LISTEN_COMPLETE" }),
            },
            ASR_NOINPUT: {
              actions: sendParent({ type: "ASR_NOINPUT" }),
            },
          },
        },
      },
    },
  },
});

export { furstate };
