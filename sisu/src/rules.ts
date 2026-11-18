// Lab 2 的规则。按 L2-17 到 L2-22 读。写完去 src/dme.ts 的 L2-23、L2-24，规则要挂进状态机才会跑。
import {
  Question,
  TotalInformationState,
  InformationState,
  Move,
  Action,
} from "./types";
import { relevant, resolves, combine } from "./semantics";
import { objectsEqual } from "./utils";

type Rules = {
  [index: string]: (
    context: TotalInformationState
  ) => ((x: void) => InformationState) | undefined;
};

export const rules: Rules = {
  clear_agenda: ({ is }) => {
    return () => ({
      ...is,
      private: { ...is.private, agenda: [] },
    });
  },

  /**
   * Grounding
   */
  get_latest_move: (context) => {
    return () => ({
      ...context.is,
      shared: {
        ...context.is.shared,
        lu: {
          moves: context.latest_moves!,
          speaker: context.latest_speaker!,
        },
      },
    });
  },

  /**
   * Integrate
   */
  /** rule 5.1 */
  integrate_usr_request: ({ is }) => {
    if (is.shared.lu!.speaker === "usr") {
      for (const move of is.shared.lu!.moves) {
        if (move.type === "request") {
          let action = move.content;
          for (const planInfo of is.domain.plans) {
            if (planInfo.type == "action" && planInfo.content == action) {
              return () => ({
                ...is,
                private: {
                  ...is.private,
                  agenda: planInfo.plan.concat(is.private.agenda),
                },
              });
            }
          }
        }
      }
    }
  },

  /** rule 2.2 */
  integrate_sys_ask: ({ is }) => {
    if (is.shared.lu!.speaker === "sys") {
      for (const move of is.shared.lu!.moves) {
        if (move.type === "ask") {
          const q = move.content;
          // TODO L2-17: 同一个问题不要再压进 QUD
          // qud.some，用 objectsEqual 和现有问题比。已经在里面就不要 return 新的 qud。
          // select_icm 道歉后会再问一遍 Which day?。没有这一段，同一个问题会叠两层。
          const alreadyThere = is.shared.qud.some((existing) =>
            objectsEqual(existing, q),
          );
          if (!alreadyThere) {
            return () => ({
              ...is,
              shared: {
                ...is.shared,
                qud: [q, ...is.shared.qud],
              },
            });
          }
        }
      }
    }
  },

  /** rule 2.3 */
  integrate_usr_ask: ({ is }) => {
    if (is.shared.lu!.speaker === "usr") {
      for (const move of is.shared.lu!.moves) {
        if (move.type === "ask") {
          const question = move.content;
          const respondAction: { type: "respond"; content: Question } = {
            type: "respond",
            content: question,
          };
          return () => ({
            ...is,
            shared: {
              ...is.shared,
              qud: [question, ...is.shared.qud],
            },
            private: {
              ...is.private,
              agenda: [respondAction, ...is.private.agenda],
            },
          });
        }
      }
    }
  },

  /** rule 2.4 */
  integrate_answer: ({ is }) => {
    const topQUD = is.shared.qud[0];
    if (topQUD) {
      for (const move of is.shared.lu!.moves) {
        if (move.type === "answer") {
          const a = move.content;
          if (relevant(is.domain, a, topQUD)) {
            let proposition = combine(is.domain, topQUD, a);
            return () => ({
              ...is,
              shared: {
                ...is.shared,
                com: [proposition, ...is.shared.com],
              },
            });
          }
        }
      }
    }
  },

  /** rule 2.6 */
  integrate_greet: ({ is }) => {
    for (const move of is.shared.lu!.moves) {
      if (move.type === "greet") {
        return () => ({
          ...is,
        });
      }
    }
  },

  // TODO L2-18: integrate_not_understood
  // lu.speaker 是 "usr"，而且 Array.isArray(lu.moves) && lu.moves.length === 0。
  // 这时 agenda 最前面插入 { type: "icm", content: null }。
  // nlu() 没听懂时返回的就是空数组。后面 select_icm 会把它说成道歉。
  integrate_not_understood: ({ is }) => {
    const lu = is.shared.lu;
    if (
      lu &&
      lu.speaker === "usr" &&
      Array.isArray(lu.moves) &&
      lu.moves.length === 0
    ) {
      const icm: Action = {type: "icm", content: null};
      return () => ({
        ...is,
        private: {
          ...is.private,
          agenda: [icm, ...is.private.agenda],
        }
      });
    }
  },

  // 原版骨架上的 rule 2.7、2.8。Lab 2 的下一步是 L2-19。
  /** TODO rule 2.7 integrate_usr_quit */

  /** TODO rule 2.8 integrate_sys_quit */

  /**
   * DowndateQUD
   */
  /** rule 2.5 */
  downdate_qud: ({ is }) => {
    const q = is.shared.qud[0];
    // TODO L2-19: QUD 空了这条规则就不适用
    // 最上面没有问题就 return。房间已经答完再收到 silence 时，qud 是空的。
    // 不挡的话，后面 resolves 会拿到 undefined。L2-8 测的就是这一段。
    if (!q) return;
    for (const p of is.shared.com) {
      if (resolves(p, q)) {
        return () => ({
          ...is,
          shared: {
            ...is.shared,
            qud: [...is.shared.qud.slice(1)],
          },
        });
      }
    }
  },

  /**
   * ExecPlan
   */
  /** rule 2.9 */
  find_plan: ({ is }) => {
    if (is.private.agenda.length > 0) {
      const action = is.private.agenda[0];
      if (action.type === "respond") {
        const question = action.content;
        for (const planInfo of is.domain.plans) {
          if (
            planInfo.type == "issue" &&
            objectsEqual(planInfo.content, question)
          ) {
            return () => ({
              ...is,
              private: {
                ...is.private,
                agenda: is.private.agenda.slice(1),
                plan: planInfo.plan,
              },
            });
          }
        }
      }
    }
  },

  /** rule 2.10 */
  remove_findout: ({ is }) => {
    if (is.private.plan.length > 0) {
      const action = is.private.plan[0];
      if (action.type === "findout") {
        const question = action.content as Question;
        for (let proposition of is.shared.com) {
          if (resolves(proposition, question)) {
            return () => ({
              ...is,
              private: {
                ...is.private,
                plan: is.private.plan.slice(1),
              },
            });
          }
        }
      }
    }
  },

  /** rule 2.11 */
  exec_consultDB: ({ is }) => {
    if (is.private.plan.length > 0) {
      const action = is.private.plan[0];
      if (action.type === "consultDB") {
        const question = action.content as Question;
        const propositionFromDB = is.database.consultDB(
          question,
          is.shared.com
        );
        if (propositionFromDB) {
          return () => ({
            ...is,
            private: {
              ...is.private,
              plan: [...is.private.plan.slice(1)],
              bel: [...is.private.bel, propositionFromDB],
            },
          });
        }
      }
    }
  },

  /**
   * Select
   */
  /** rule 2.12 */
  select_from_plan: ({ is }) => {
    if (is.private.agenda.length === 0 && !!is.private.plan[0]) {
      const action = is.private.plan[0];
      return () => ({
        ...is,
        private: {
          ...is.private,
          agenda: [action, ...is.private.agenda],
        },
      });
    }
  },

  /** rule 2.13 */
  select_ask: ({ is }) => {
    let newIS = is;
    if (
      is.private.agenda[0] &&
      ["findout", "raise"].includes(is.private.agenda[0].type)
    ) {
      const q = is.private.agenda[0].content as Question;
      if (is.private.plan[0] && is.private.plan[0].type === "raise") {
        newIS = {
          ...is,
          next_moves: [...is.next_moves, { type: "ask", content: q }],
          private: { ...is.private, plan: [...is.private.plan.slice(1)] },
        };
      } else {
        newIS = {
          ...is,
          next_moves: [...is.next_moves, { type: "ask", content: q }],
        };
      }
      return () => newIS;
    }
  },

  /** rule 2.14 */
  select_respond: ({ is }) => {
    if (
      is.private.agenda.length === 0 &&
      is.private.plan.length === 0 &&
      is.shared.qud[0]
    ) {
      const topQUD = is.shared.qud[0];
      for (const bel of is.private.bel) {
        if (
          !is.shared.com.some((x) => objectsEqual(x, bel)) &&
          relevant(is.domain, bel, topQUD)
        ) {
          const respondAction: Action = { type: "respond", content: topQUD };
          return () => ({
            ...is,
            private: {
              ...is.private,
              agenda: [respondAction, ...is.private.agenda],
            },
          });
        }
      }
    }
  },

  select_answer: ({ is }) => {
    if (is.private.agenda[0] && is.private.agenda[0].type === "respond") {
      const question = is.private.agenda[0].content as Question;
      for (const bel of is.private.bel) {
        if (
          !is.shared.com.some((x) => objectsEqual(x, bel)) &&
          relevant(is.domain, bel, question)
        ) {
          const answerMove: Move = { type: "answer", content: bel };
          return () => ({
            ...is,
            next_moves: [...is.next_moves, answerMove],
          });
        }
      }
    }
  },

  /** only for greet for now */
  select_other: ({ is }) => {
    if (is.private.agenda[0] && is.private.agenda[0].type === "greet") {
      return () => ({
        ...is,
        next_moves: [...is.next_moves, is.private.agenda[0] as Move],
      });
    }
  },

  // TODO L2-20: select_icm
  // agenda[0].type 是 "icm" 才进。
  // next_moves 先放 { type: "icm", content: "sem*neg" }。
  // plan[0] 是 findout 或 raise，而且 content 有值，再追加 { type: "ask", content: step.content }。
  // 然后 agenda 去掉这一条。plan 不动，所以下一轮还会再问。L2-4 里的 "Sorry, I didn't understand. Which day?" 就是这两句。
  select_icm: ({ is }) => {
    if (is.private.agenda[0] && is.private.agenda[0].type === "icm") {
      const moves: Move[] = [{ type: "icm", content: "sem*neg" }];
      const step = is.private.plan[0];
      if (
        step &&
        (step.type === "findout" || step.type === "raise") &&
        step.content
      ) {
        moves.push({ type: "ask", content: step.content });
      }
      return () => ({
        ...is,
        next_moves: [...is.next_moves, ...moves],
        private: {
          ...is.private,
          agenda: is.private.agenda.slice(1),
        },
      });
    }

  },

  // TODO L2-21: integrate_no_contact
  // 用户的 move 里有 { type: "icm", content: "con*neg" }。
  // agenda 最前面插入 { type: "no_contact", content: null }。
  // 测试里 "(silence)" 送的就是这个 move。isu.ts 没听见时也送这个。
  integrate_no_contact: ({ is }) => {
    const lu = is.shared.lu;
    if (lu && lu.speaker === "usr") {
      for (const move of lu.moves) {
        if (move.type === "icm" && move.content === "con*neg") {
          const action: Action = { type: "no_contact", content: null };
          return () => ({
            ...is,
            private: {
              ...is.private,
              agenda: [action, ...is.private.agenda],
            },
          });
        }
      }
    }
  },

  // TODO L2-22: select_no_contact
  // agenda[0].type 是 "no_contact"。
  // next_moves 先放 { type: "icm", content: "con*neg" }，nlg 会说 "Are you there?"。
  // plan 上还有 findout 或 raise，再追加那道 ask。没有未完成的问题就只说第一句。
  // agenda 去掉这一条。L2-6 只有 "Are you there?"，L2-7 是 "Are you there? Which day?"。
  select_no_contact: ({ is }) => {
    if (is.private.agenda[0] && is.private.agenda[0].type === "no_contact") {
      const moves: Move[] = [{ type: "icm", content: "con*neg" }];
      const step = is.private.plan[0];
      if (
        step &&
        (step.type === "findout" || step.type === "raise") &&
        step.content
      ) {
        moves.push({ type: "ask", content: step.content });
      }
      return () => ({
        ...is,
        next_moves: [...is.next_moves, ...moves],
        private: {
          ...is.private,
          agenda: is.private.agenda.slice(1),
        },
      });
    }
  },

};
