// Lab 2。听懂表是 L2-12，说出来的句子是 L2-13、L2-14。领域在 src/is.ts。
import { Move } from "./types";
import { objectsEqual, WHQ } from "./utils";

interface NLUMapping {
  [index: string]: Move[];
}
type NLGMapping = [Move, string][];

export const nluMapping: NLUMapping = {
  "where is the lecture?": [
    {
      type: "ask",
      content: WHQ("booking_room"),
    },
  ],
  "what's your favorite food?": [
    {
      type: "ask",
      content: WHQ("favorite_food"),
    },
  ],
  pizza: [
    {
      type: "answer",
      content: "pizza",
    },
  ],
  "dialogue systems 2": [
    {
      type: "answer",
      content: "LT2319",
    },
  ],
  "dialogue systems": [
    {
      type: "answer",
      content: "LT2319",
    },
  ],
  // TODO L2-12: 听懂星期几
  // 键是用户原句的小写。三条都是 { type: "answer", content: "friday" | "thursday" | "tuesday" }。
  // content 必须和 L2-9 的 individuals 同名。表里没有的句子，下面 nlu() 返回 []。
  // rules.ts 的 integrate_not_understood 看到空数组就道歉。
  friday: [{ type: "answer", content: "friday" }],
  thursday: [{ type: "answer", content: "thursday" }],
  tuesday: [{ type: "answer", content: "tuesday" }],
};

const nlgMapping: NLGMapping = [
  [{ type: "ask", content: WHQ("booking_course") }, "Which course?"],
  [{ type: "greet", content: null }, "Hello! You can ask me anything!"],
  [
    {
      type: "answer",
      content: { predicate: "favorite_food", argument: "pizza" },
    },
    "Pizza.",
  ],
  [
    {
      type: "answer",
      content: { predicate: "booking_room", argument: "G212" },
    },
    "The lecture is in G212.",
  ],
  // TODO L2-13: 两种负反馈的句子
  // { type: "icm", content: "sem*neg" } → "Sorry, I didn't understand."。select_icm 放进 next_moves 的就是这个 move。
  // { type: "icm", content: "con*neg" } → "Are you there?"。select_no_contact 用这个。
  // 两句连着说时，nlg 用空格拼起来，所以测试里能看到 "Sorry, I didn't understand. Which day?"。
  [{ type: "icm", content: "sem*neg" }, "Sorry, I didn't understand."],
  [{ type: "icm", content: "con*neg" }, "Are you there?"],
  // TODO L2-14: 问日子，以及周四、周二的房间
  // { type: "ask", content: WHQ("booking_day") } → "Which day?"。
  // booking_room / J440 → "The lecture is in J440."。G212 那句原来就有。
  [{ type: "ask", content: WHQ("booking_day") }, "Which day?"],
  [
    {
      type: "answer",
      content: { predicate: "booking_room", argument: "J440" },
    },
    "The lecture is in J440.",
  ],
];

export function nlg(moves: Move[]): string {
  console.log("generating moves", moves);
  function generateMove(move: Move): string {
    const mapping = nlgMapping.find((x) => objectsEqual(x[0], move));
    if (mapping) {
      return mapping[1];
    }
    throw new Error(`Failed to generate move ${JSON.stringify(move)}`);
  }
  const utterance = moves.map(generateMove).join(" ");
  console.log("generated utterance:", utterance);
  return utterance;
}

// 精确匹配，键要小写。没有就返回 []。VG-B 的 nluWithRetrieval 先调这个，没有再去 Qdrant。
export function nlu(utterance: string): Move[] {
  return nluMapping[utterance.toLowerCase()] || [];
}
