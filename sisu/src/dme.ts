// Lab 2。规则写在 src/rules.ts。本文件只看 L2-23、L2-24：把新规则挂进 always。
import { setup, assign, sendTo, AnyTransitionConfig } from "xstate";
import { rules } from "./rules";
import { SaysMovesEvent, DMEEvent, DMEContext } from "./types";

/**
 * Creates a transition with a guarded ISU.
 *
 * @param nextState Target state.
 * @param ruleName Name of ISU rule.
 * @param [sendBackNextMoves=false] If `true`, communicate next move to the parent machine.
 */
function isuTransition(
  nextState: string,
  ruleName: string,
  sendBackNextMoves: boolean = false
): AnyTransitionConfig {
  return {
    target: nextState,
    guard: { type: "isu", params: { name: ruleName } },
    actions: [{ type: "isu", params: { name: ruleName } }],
  };
}

export const dme = setup({
  types: {} as {
    input: DMEContext;
    context: DMEContext;
    events: DMEEvent;
  },
  guards: {
    isu: ({ context }, params: { name: string }) =>
      !!rules[params.name](context),
    latestSpeakerIsUsr: ({ context }) => {
      return context.latest_speaker == "usr";
    },
  },
  actions: {
    sendBackNextMoves: sendTo(
      ({ context }) => context.parentRef,
      ({ context }) => {
        return {
          type: "NEXT_MOVES",
          value: context.is.next_moves,
        };
      }
    ),
    isu: assign(({ context }, params: { name: string }) => {
      let ruleName = params.name;
      let newIS = rules[ruleName](context)!(); // we assume that this is never called without a guard
      console.info(`[ISU ${ruleName}]`);
      console.dir(newIS, { depth: null, colors: true });
      return { is: newIS };
    }),
    updateLatestMoves: assign(({ context, event }) => {
      console.info("[DM updateLatestMoves]");
      console.dir(event, { depth: null, colors: true });
      return {
        latest_moves: (event as SaysMovesEvent).value.moves,
        latest_speaker: (event as SaysMovesEvent).value.speaker,
        is: {
          ...context.is,
          next_moves: [],
        },
      };
    }),
  },
}).createMachine({
  context: ({ input }) => {
    return input;
  },
  initial: "Select",
  states: {
    Select: {
      initial: "SelectAction",
      states: {
        SelectAction: {
          always: [
            isuTransition("SelectMove", "select_respond"),
            isuTransition("SelectMove", "select_from_plan"),
            { target: "SelectMove" }, // 原版备注：问候需要这一跳。不是这次实验的步骤。
          ],
        },
        SelectMove: {
          always: [
            // TODO L2-23: 选句时先看两种负反馈
            // always 按顺序试。isuTransition 的 guard 是这条规则有没有返回更新函数。
            // select_icm、select_no_contact 放在 select_ask 前面。
            // 道歉或“Are you there?”要和重复的问题同一次说出去。放后面会被 select_ask 先抢走。
            isuTransition("SelectionDone", "select_icm"),
            isuTransition("SelectionDone", "select_no_contact"),
            isuTransition("SelectionDone", "select_ask"),
            isuTransition("SelectionDone", "select_answer"),
            isuTransition("SelectionDone", "select_other"),
            { target: "SelectionDone" },
          ],
        },
        SelectionDone: {
          always: [{ actions: [{ type: "sendBackNextMoves" }] }],
          type: "final",
        },
      },
      onDone: "Update",
    },
    Update: {
      initial: "Init",
      states: {
        Init: {
          always: isuTransition("Grounding", "clear_agenda"),
        },
        Grounding: {
          // 原版备注：这里以后可能改名叫 Perception。不是这次实验的步骤。
          on: {
            SAYS: {
              target: "Integrate",
              actions: [
                {
                  type: "updateLatestMoves",
                },
                { type: "isu", params: { name: "get_latest_move" } },
              ],
            },
          },
        },
        Integrate: {
          always: [
            isuTransition("DowndateQUD", "integrate_usr_request"),
            isuTransition("DowndateQUD", "integrate_sys_ask"),
            isuTransition("DowndateQUD", "integrate_usr_ask"),
            isuTransition("DowndateQUD", "integrate_answer"),
            isuTransition("DowndateQUD", "integrate_greet"),
            // TODO L2-24: 听完之后接住没听懂和没接触上
            // integrate_not_understood 接 moves 是 [] 的情况，对应 L2-18。
            // integrate_no_contact 接 con*neg，对应 L2-21。
            // 两条都放在 integrate_greet 后面。最后那条无条件去 DowndateQUD，所以新规则必须写在它前面。
            // L2-17 改的是原来就有的 integrate_sys_ask，不用再加一行。
            isuTransition("DowndateQUD", "integrate_not_understood"),
            isuTransition("DowndateQUD", "integrate_no_contact"),
            { target: "DowndateQUD" },
          ],
        },
        DowndateQUD: {
          always: [
            isuTransition("LoadPlan", "downdate_qud"),
            isuTransition("LoadPlan", "find_plan"),
            { target: "LoadPlan" },
          ],
        },
        LoadPlan: {
          always: { target: "ExecPlan" },
        },
        ExecPlan: {
          always: [
            isuTransition("ExecPlan", "remove_findout"),
            isuTransition("ExecPlan", "exec_consultDB"),
            { target: "FinalGroup" },
          ],
        },
        FinalGroup: {
          type: "final",
        },
      },
      onDone: [
        {
          target: "Select",
          guard: "latestSpeakerIsUsr",
        },
        { target: "Update" },
      ],
    },
  },
});
