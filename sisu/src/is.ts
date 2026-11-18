// Lab 2 Task 1。先看完 test/dme.test.ts 的 L2-2、L2-3，再读本文件 L2-9 到 L2-11。
import { InformationState } from "./types";
import {
  objectsEqual,
  WHQ,
  findout,
  consultDB,
  getFactArgument,
} from "./utils";

export const initialIS = (): InformationState => {
  const predicates: { [index: string]: string } = {
    // Mapping from predicate to sort
    favorite_food: "food",
    booking_course: "course",
    // TODO L2-9: 日子这个类型
    // predicates 加上 booking_day: "day"。
    // individuals 加上 friday、thursday、tuesday，sort 都是 "day"。
    // consultDB 和 nlug 的 answer content 用的就是这三个名字。
    booking_day: "day",
  };

  const individuals: { [index: string]: string } = {
    // Mapping from individual to sort
    pizza: "food",
    LT2319: "course",
    friday: "day",
    thursday: "day",
    tuesday: "day",
  };
  return {
    domain: {
      predicates: predicates,
      individuals: individuals,
      plans: [
        {
          type: "issue",
          content: WHQ("booking_room"),
          plan: [
            // TODO L2-10: 问房间之前先问日子
            // 三步按这个顺序：findout(WHQ("booking_day"))、findout(WHQ("booking_course"))、consultDB(WHQ("booking_room"))。
            // 用户问 Where is the lecture? 之后，select 按这个顺序问。L2-2 里系统的第二句就是 Which day?
            findout(WHQ("booking_day")),
            findout(WHQ("booking_course")),
            consultDB(WHQ("booking_room")),
          ],
        },
      ],
    },
    database: {
      consultDB: (question, facts) => {
        if (objectsEqual(question, WHQ("booking_room"))) {
          const course = getFactArgument(facts, "booking_course");
          // TODO L2-11: 用课程和日子查房间
          // getFactArgument(facts, "booking_day") 读已经记下的日子。
          // LT2319 且 friday → { predicate: "booking_room", argument: "G212" }。
          // LT2319 且 thursday 或 tuesday → argument 是 "J440"。
          // 对不上就落到函数末尾的 return null，房间不会写进 bel。
          const day = getFactArgument(facts, "booking_day");
          if (course == "LT2319" && day == "friday") {
            return { predicate: "booking_room", argument: "G212" };
          }
          if (
            course == "LT2319" &&
            (day == "thursday" || day == "tuesday")
          ) {
            return { predicate: "booking_room", argument: "J440" };
          }
        }
        return null;
      },
    },
    next_moves: [],
    private: {
      plan: [],
      agenda: [
        {
          type: "greet",
          content: null,
        },
      ],
      bel: [{ predicate: "favorite_food", argument: "pizza" }],
    },
    shared: { lu: undefined, qud: [], com: [] },
  };
};
