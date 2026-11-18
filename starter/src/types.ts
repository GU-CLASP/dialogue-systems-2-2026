// Lab 1。先读 L1-1、L1-2，然后去 rag/src/main.ts 看 L1-3。
import { Hypothesis, SpeechStateExternalEvent } from "speechstate";
import { AnyActorRef } from "xstate";

// TODO L1-1: Message
// role 只有 "assistant"、"user"、"system"。content 是这一句的原文。
// dm.ts 的 messages 数组、chatCompletion 的入参，用的都是这个形状。
export type Message = {
  role: "assistant" | "user" | "system";
  content: string;
};

export interface DMContext {
  spstRef: AnyActorRef;
  lastResult: Hypothesis[] | null;
  // TODO L1-2: messages 和 ragContext
  // messages 从第一句 system 一直追加，给 LLM 当对话历史。
  // ragContext 只放本轮从 Qdrant 查到的文档，chatCompletion 把它拼进 system。下一轮检索会盖掉。
  messages: Message[];
  ragContext: string;
}

export type DMEvents = SpeechStateExternalEvent | { type: "CLICK" } | {type: "DONE"};
