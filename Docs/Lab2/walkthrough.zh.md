# 用一条对话把 types.ts 走一遍

下面这张图是主线。编号后面的每一节，就是这一拍当时的数据。数据的字段名和 `sisu/src/types.ts` 一致，可以直接对着文件看。

`domain` 和 `database` 从开机起就不变，只在第 0 节写全。后面的快照里仍保留这两个字段，表示它们还在 `is` 里面。

```mermaid
sequenceDiagram
  participant User as 用户
  participant DM as 外层 DM
  participant DME as 内层 DME
  participant IS as 笔记本 is

  Note over IS: 0 打招呼已经结束
  User->>DM: where is the lecture?
  Note over DM: 1 句子变成 AskMove
  DM->>DME: 2 SAYS，说话人 usr
  DME->>IS: 3 lu、qud，再把计划装进 plan
  DME->>IS: 4 next_moves = ask 星期
  DME->>DM: 5 NEXT_MOVES
  DM->>User: Which day?
  DM->>DME: 6 系统这句也要 SAYS 回来
  User->>DM: friday
  Note over DM: 7 AnswerMove，内容还是字符串
  DM->>DME: SAYS，说话人 usr
  DME->>IS: 8 com 写入星期五，plan 前进一步
  DME->>DM: NEXT_MOVES 问课程
  DM->>User: Which course?
  DM->>DME: SAYS，说话人 sys
  User->>DM: dialogue systems 2
  DM->>DME: SAYS，说话人 usr
  DME->>IS: 9 com 写入课程，consultDB 得到 G212，写入 bel
  DME->>IS: 10 next_moves = answer 这条事实
  DME->>DM: NEXT_MOVES
  DM->>User: The lecture is in G212.
  DM->>DME: SAYS，说话人 sys
  DME->>IS: 11 这条答案写入 com，qud 清空
```

图比上次多了系统说完之后送回 DME 的 `SAYS`。`qud` 和 `com` 是在这句回来时改的，不在念出英文的那一瞬间改。

## 图上的词，对应哪个类型

整本快照的类型是 `TotalInformationState`（`types.ts` 85–93 行）。它只有三块：

```ts
interface TotalInformationState {
  latest_speaker?: "usr" | "sys";
  latest_moves?: Move[];
  is: InformationState;
}
```

`is` 里面的格子：

```ts
interface InformationState {
  next_moves: Move[];
  domain: Domain;
  database: Database;
  private: {
    agenda: Action[];
    plan: Action[];
    bel: Proposition[];
  };
  shared: {
    lu?: { speaker: "usr" | "sys"; moves: Move[] };
    qud: Question[];
    com: Proposition[];
  };
}
```

5–42 行定义的是这些格子里装的值：

| 图上写的 | 类型 | 这一条对话里的具体值 |
|---|---|---|
| 问星期、问教室 | `Question` | `{ type: "whq", predicate: "booking_day" }` |
| 一条事实 | `Proposition` | `{ predicate: "booking_room", argument: "G212" }` |
| 用户说的 `friday` | `ShortAnswer` | `"friday"`，就是 `string` |
| 用户问教室 | `AskMove` | `{ type: "ask", content: Question }` |
| 用户回答 | `AnswerMove` | `{ type: "answer", content: ShortAnswer }` |
| 系统报房间 | `AnswerMove` | `{ type: "answer", content: Proposition }` |
| 打招呼 | `OtherMove` | `{ type: "greet", content: null }` |
| 上面三种合称 | `Move` | `AskMove`、`AnswerMove` 或 `OtherMove` |
| 计划里的一步 | `Action` | `{ type: "findout" \| "consultDB" \| "respond", content: Question \| null }` |
| 装进 `plan` 的那一整条 | `PlanInfo` | `{ type: "issue", content: Question, plan: Action[] }` |
| 查房间 | `Database.consultDB` | `(Question, Proposition[]) => Proposition \| null` |
| `SAYS` | `SaysMovesEvent` | `{ type: "SAYS", value: { speaker, moves } }` |
| `NEXT_MOVES` | `NextMovesEvent` | `{ type: "NEXT_MOVES", value: Move[] }` |

`Move` 是已经说出口、或准备说出口的话，出现在 `latest_moves`、`lu.moves`、`next_moves`。`Action` 是还没说出口的待办，出现在 `agenda` 和 `plan`。`findout` 只是 `Action`；变成嘴上的话时，才写成 `AskMove`。

## 0. 打招呼已经结束

此时 DME 上的整份记录是：

```ts
const atStart: TotalInformationState = {
  latest_speaker: "sys",
  latest_moves: [{ type: "greet", content: null }], // OtherMove
  is: {
    next_moves: [],
    domain: {
      predicates: {
        favorite_food: "food",
        booking_course: "course",
        booking_day: "day",
      },
      individuals: {
        pizza: "food",
        LT2319: "course",
        friday: "day",
        thursday: "day",
        tuesday: "day",
      },
      plans: [
        {
          type: "issue",
          content: { type: "whq", predicate: "booking_room" }, // Question
          plan: [
            { type: "findout", content: { type: "whq", predicate: "booking_day" } },
            { type: "findout", content: { type: "whq", predicate: "booking_course" } },
            { type: "consultDB", content: { type: "whq", predicate: "booking_room" } },
          ],
        },
      ],
    },
    database: {
      consultDB: (q, facts) => {
        // 星期五且课程 LT2319 → { predicate: "booking_room", argument: "G212" }
        // 星期四或星期二且课程 LT2319 → { predicate: "booking_room", argument: "J440" }
        // 否则 null
      },
    },
    private: {
      agenda: [],
      plan: [],
      bel: [{ predicate: "favorite_food", argument: "pizza" }],
    },
    shared: {
      lu: { speaker: "sys", moves: [{ type: "greet", content: null }] },
      qud: [],
      com: [],
    },
  },
};
```

`domain.plans[0]` 的类型就是 `PlanInfo`。它先待在参考资料里，要等用户真的问到 `booking_room`，里面的 `Action[]` 才会被抄进 `private.plan`。

后面把这份 `domain` 和 `database` 简称「同第 0 节」。

## 1. 句子变成 AskMove

`where is the lecture?` 还只是字符串，`types.ts` 里没有「英文原句」这个类型。`nlu` 把它变成 `Move[]`：

```ts
const lastUserMoves: Move[] = [
  {
    type: "ask",
    content: { type: "whq", predicate: "booking_room" },
  },
];
```

这一个元素是 `AskMove`。`content` 是 `Question`。外层把它记在 `DMContext.lastUserMoves`。笔记本还是第 0 节，没有变。

## 2. 送给 DME 的信封

```ts
const event: SaysMovesEvent = {
  type: "SAYS",
  value: {
    speaker: "usr",
    moves: lastUserMoves,
  },
};
```

`SaysMovesEvent` 是 `DMEEvent` 唯一的一种。DME 不接收英文。

## 3. 写入 lu、qud，再装上 plan

`SAYS` 先落到 `TotalInformationState` 顶部的两个字段，并抄进 `shared.lu`。用户这句是 `ask`，所以问题压进 `qud`，议程放上一个 `respond`：

```ts
{
  latest_speaker: "usr",
  latest_moves: lastUserMoves,
  is: {
    next_moves: [],
    domain, // 同第 0 节
    database, // 同第 0 节
    private: {
      agenda: [
        { type: "respond", content: { type: "whq", predicate: "booking_room" } },
      ],
      plan: [],
      bel: [{ predicate: "favorite_food", argument: "pizza" }],
    },
    shared: {
      lu: { speaker: "usr", moves: lastUserMoves },
      qud: [{ type: "whq", predicate: "booking_room" }],
      com: [],
    },
  },
}
```

`agenda[0]` 是 `Action`，不是 `Move`。`respond` 不会被念出来。

接着拿这个 `Question` 去对 `domain.plans`。对上的是第 0 节那条 `type: "issue"` 的 `PlanInfo`。`respond` 从议程拿掉，`PlanInfo.plan` 整份抄进 `private.plan`：

```ts
private: {
  agenda: [],
  plan: [
    { type: "findout", content: { type: "whq", predicate: "booking_day" } },
    { type: "findout", content: { type: "whq", predicate: "booking_course" } },
    { type: "consultDB", content: { type: "whq", predicate: "booking_room" } },
  ],
  bel: [{ predicate: "favorite_food", argument: "pizza" }],
}
```

`qud` 这时只有教室这一个问题。星期还没问出口，所以还没进 `qud`。

## 4. 选出「问星期」

`plan[0]` 被复制到议程，再翻译成准备说的话。计划先不撕。

```ts
is.next_moves = [
  { type: "ask", content: { type: "whq", predicate: "booking_day" } }, // AskMove
];
is.private.agenda = [
  { type: "findout", content: { type: "whq", predicate: "booking_day" } }, // Action
];
is.private.plan = [ /* 仍是第 3 节那三步 */ ];
```

同一个问题，议程上是 `Action`，`next_moves` 里是 `AskMove`。

## 5. 交回外层的信封

```ts
const event: NextMovesEvent = {
  type: "NEXT_MOVES",
  value: [
    { type: "ask", content: { type: "whq", predicate: "booking_day" } },
  ],
};
```

`nlg` 把这个 `AskMove` 念成 `Which day?`。英文不写回笔记本。

## 6. 系统这句回到笔记本

进入听的阶段时，议程先被清空。然后系统自己的 `SAYS` 到达：

```ts
const event: SaysMovesEvent = {
  type: "SAYS",
  value: {
    speaker: "sys",
    moves: [
      { type: "ask", content: { type: "whq", predicate: "booking_day" } },
    ],
  },
};
```

处理完的整份记录：

```ts
const afterAskingDay: TotalInformationState = {
  latest_speaker: "sys",
  latest_moves: [
    { type: "ask", content: { type: "whq", predicate: "booking_day" } },
  ],
  is: {
    next_moves: [],
    domain, // 同第 0 节
    database, // 同第 0 节
    private: {
      agenda: [],
      plan: [
        { type: "findout", content: { type: "whq", predicate: "booking_day" } },
        { type: "findout", content: { type: "whq", predicate: "booking_course" } },
        { type: "consultDB", content: { type: "whq", predicate: "booking_room" } },
      ],
      bel: [{ predicate: "favorite_food", argument: "pizza" }],
    },
    shared: {
      lu: {
        speaker: "sys",
        moves: [
          { type: "ask", content: { type: "whq", predicate: "booking_day" } },
        ],
      },
      qud: [
        { type: "whq", predicate: "booking_day" },
        { type: "whq", predicate: "booking_room" },
      ],
      com: [],
    },
  },
};
```

`qud[0]` 现在是星期。教室还在下面。`plan[0]` 仍是 `findout` 星期，因为用户还没回答。说话人是 `sys`，系统停在这里等。

## 7. friday 仍是字符串

```ts
const moves: Move[] = [{ type: "answer", content: "friday" }];
```

这是 `AnswerMove`，`content` 走的是 `Proposition | ShortAnswer` 里的 `ShortAnswer`。它还不是 `{ predicate, argument }`。

信封：

```ts
const event: SaysMovesEvent = {
  type: "SAYS",
  value: { speaker: "usr", moves },
};
```

## 8. 配成事实，计划前进一步

`qud[0]` 是 `booking_day`，种类是 `day`。`friday` 在 `domain.individuals` 里的种类也是 `day`。于是 `ShortAnswer` 被配成 `Proposition`，放到 `com` 最前面。这个 `Proposition` 能回答 `qud[0]`，星期从 `qud` 拿掉，`plan` 的第一步也撕掉。

```ts
const afterFriday: TotalInformationState = {
  latest_speaker: "usr",
  latest_moves: [{ type: "answer", content: "friday" }],
  is: {
    next_moves: [],
    domain, // 同第 0 节
    database, // 同第 0 节
    private: {
      agenda: [],
      plan: [
        { type: "findout", content: { type: "whq", predicate: "booking_course" } },
        { type: "consultDB", content: { type: "whq", predicate: "booking_room" } },
      ],
      bel: [{ predicate: "favorite_food", argument: "pizza" }],
    },
    shared: {
      lu: {
        speaker: "usr",
        moves: [{ type: "answer", content: "friday" }],
      },
      qud: [{ type: "whq", predicate: "booking_room" }],
      com: [{ predicate: "booking_day", argument: "friday" }],
    },
  },
};
```

说话人是用户，所以接着选下一句。和问星期相同：`plan[0]` 复制到议程，再变成 `AskMove`。

```ts
is.next_moves = [
  { type: "ask", content: { type: "whq", predicate: "booking_course" } },
];
```

`NEXT_MOVES` 把这个数组交出去，念成 `Which course?`。系统的 `SAYS` 回来之后，课程压到 `qud` 最上面，议程再次被清空。计划仍从「弄清课程」开始：

```ts
const afterAskingCourse: TotalInformationState = {
  latest_speaker: "sys",
  latest_moves: [
    { type: "ask", content: { type: "whq", predicate: "booking_course" } },
  ],
  is: {
    next_moves: [],
    domain, // 同第 0 节
    database, // 同第 0 节
    private: {
      agenda: [],
      plan: [
        { type: "findout", content: { type: "whq", predicate: "booking_course" } },
        { type: "consultDB", content: { type: "whq", predicate: "booking_room" } },
      ],
      bel: [{ predicate: "favorite_food", argument: "pizza" }],
    },
    shared: {
      lu: {
        speaker: "sys",
        moves: [
          { type: "ask", content: { type: "whq", predicate: "booking_course" } },
        ],
      },
      qud: [
        { type: "whq", predicate: "booking_course" },
        { type: "whq", predicate: "booking_room" },
      ],
      com: [{ predicate: "booking_day", argument: "friday" }],
    },
  },
};
```

## 9. 课程写入 com，查表结果写入 bel

用户这句同样是 `AnswerMove`，内容仍是 `ShortAnswer`：

```ts
const event: SaysMovesEvent = {
  type: "SAYS",
  value: {
    speaker: "usr",
    moves: [{ type: "answer", content: "LT2319" }],
  },
};
```

`LT2319` 的种类是 `course`，对得上 `booking_course`。配成事实后，`com` 和 `qud` 变成：

```ts
shared.com = [
  { predicate: "booking_course", argument: "LT2319" },
  { predicate: "booking_day", argument: "friday" },
];
shared.qud = [{ type: "whq", predicate: "booking_room" }];
```

`plan[0]` 的 `findout` 被撕掉，下一步就是 `consultDB`。调用方式和 `Database` 的类型一致：

```ts
database.consultDB(
  { type: "whq", predicate: "booking_room" }, // Question
  shared.com, // Proposition[]
);
// 返回 Proposition，不是 null
// { predicate: "booking_room", argument: "G212" }
```

返回值追加进 `bel`。这一步没有新的英文，也还没进 `com`。查完后：

```ts
const afterLookup: TotalInformationState = {
  latest_speaker: "usr",
  latest_moves: [{ type: "answer", content: "LT2319" }],
  is: {
    next_moves: [],
    domain, // 同第 0 节
    database, // 同第 0 节
    private: {
      agenda: [],
      plan: [],
      bel: [
        { predicate: "favorite_food", argument: "pizza" },
        { predicate: "booking_room", argument: "G212" },
      ],
    },
    shared: {
      lu: {
        speaker: "usr",
        moves: [{ type: "answer", content: "LT2319" }],
      },
      qud: [{ type: "whq", predicate: "booking_room" }],
      com: [
        { predicate: "booking_course", argument: "LT2319" },
        { predicate: "booking_day", argument: "friday" },
      ],
    },
  },
};
```

## 10. 从 bel 选出要说的 AnswerMove

`agenda` 和 `plan` 都空了，`qud[0]` 还是教室，`bel` 里有一条谓词相同、而且还没出现在 `com` 里的 `Proposition`。Select 先放一个 `Action`，再把它写成 `Move`：

```ts
is.private.agenda = [
  { type: "respond", content: { type: "whq", predicate: "booking_room" } },
];
is.next_moves = [
  {
    type: "answer",
    content: { predicate: "booking_room", argument: "G212" },
  },
];
```

这里的 `AnswerMove.content` 已经是 `Proposition`。用户说 `friday` 时，`content` 还是 `ShortAnswer`。两种都是 `AnswerMove`，对应 `types.ts` 35–37 行的联合类型。

交给外层：

```ts
const event: NextMovesEvent = {
  type: "NEXT_MOVES",
  value: [
    {
      type: "answer",
      content: { predicate: "booking_room", argument: "G212" },
    },
  ],
};
```

念出来是 `The lecture is in G212.`

## 11. 说出口之后，qud 清空

系统这句 `SAYS` 回来。`answer` 的 `Proposition` 对得上 `qud[0]`，于是同一条事实再放入 `com`，教室这个问题被拿掉。进入这轮听的阶段时，议程里的 `respond` 已经被清空。

```ts
const atEnd: TotalInformationState = {
  latest_speaker: "sys",
  latest_moves: [
    {
      type: "answer",
      content: { predicate: "booking_room", argument: "G212" },
    },
  ],
  is: {
    next_moves: [],
    domain, // 同第 0 节
    database, // 同第 0 节
    private: {
      agenda: [],
      plan: [],
      bel: [
        { predicate: "favorite_food", argument: "pizza" },
        { predicate: "booking_room", argument: "G212" },
      ],
    },
    shared: {
      lu: {
        speaker: "sys",
        moves: [
          {
            type: "answer",
            content: { predicate: "booking_room", argument: "G212" },
          },
        ],
      },
      qud: [],
      com: [
        { predicate: "booking_room", argument: "G212" },
        { predicate: "booking_course", argument: "LT2319" },
        { predicate: "booking_day", argument: "friday" },
      ],
    },
  },
};
```

`bel` 里的房间还在。`com` 里这份是说出口之后双方算数的同一条 `Proposition`。说话人是 `sys`，停在这里等下一句。

如果用户说的是 `Thursday` 或 `Tuesday`，第 9 节 `consultDB` 返回的是 `{ predicate: "booking_room", argument: "J440" }`。`bel`、`next_moves`、`com` 里的 `argument` 跟着变成 `"J440"`，其余字段的变化相同。
