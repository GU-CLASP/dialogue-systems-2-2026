# 顺着数据看这套对话系统

这份文档按现在的 `sisu/` 来写。三条例子都能在 `sisu/test/dme.test.ts` 里跑通。专有名词保持代码里的英文，旁边用大白话说明。

先记住一件事：规则改来改去的是同一本笔记本 `InformationState`。外面的语音和测试只负责两头的翻译，不另记一份对话。

## 两层机器

```text
用户说的英文
    │  nlu（nlug.ts）把句子变成 Move
    ▼
SAYS 事件 ──────────────────────────────► 内层 DME（dme.ts + rules.ts）
                                              改笔记本 InformationState
NEXT_MOVES ◄────────────────────────────── 选出 next_moves
    │  nlg 把 Move 变回英文
    │  同时把系统自己刚说的 Move 再包成 SAYS 送回去
    ▼
用户听到的英文
```

- **DM**（`isu.ts`）是外层，对话管理器。它管麦克风、把句子变成 `Move`、把 `Move` 念出来。自动测试用 `dme.test.ts` 代替这一层，所以不打开麦克风也能走同一本笔记本。
- **DME**（`dme.ts`）是内层，对话举动引擎。它只接收 `SAYS`，按固定顺序试规则，再用 `NEXT_MOVES` 把要说的话交出去。

`domain` 和 `database` 是开机时放进笔记本的参考资料。后面的例子里这两块不再重复贴出。

## 小结构

一句英文进了系统之后，就不再以字符串的形式被规则使用。规则只看下面这几种值。

一个问题。这里只有「某个谓词的值是什么」。

```ts
type Question = { type: "whq"; predicate: string };

// 「教室在哪」
{ type: "whq", predicate: "booking_room" }
```

一条已经配对好的事实。

```ts
type Proposition = { predicate: string; argument: string };

// 「教室是 G212」
{ predicate: "booking_room", argument: "G212" }
```

用户刚说上来、还没配成事实的短回答，就是一个字符串，例如 `"friday"`、`"LT2319"`。

`Move` 是一句已经理解好的话。`Action` 是系统打算做、用户还听不见的一步。两者名字有重叠，放的格子不同。

| | 出现在 | 这套系统里实际用到的 |
|---|---|---|
| `Move` | `lu`、`latest_moves`、`next_moves` | `greet` 打招呼；`ask` 提问，内容是 `Question`；`answer` 回答，内容是短回答或 `Proposition`；`icm` 沟通修复，内容是 `"sem*neg"`（没听懂）或 `"con*neg"`（没听到声音） |
| `Action` | `agenda`、`plan` | `greet`；`findout` 去弄清一个问题；`consultDB` 按已知事实查一次；`respond` 用已有事实回答当前问题；`icm`；`no_contact` |

`respond` 只活在议程上，不会被念出来。念出来的是后面配上事实的 `answer`。

两个事件就是信封：

```ts
// 谁说了一批 Move。用户和系统自己都走这个事件。
{ type: "SAYS", value: { speaker: "usr" | "sys", moves: Move[] } }

// 内层选出的、准备念出来的话。
{ type: "NEXT_MOVES", value: Move[] }
```

## 笔记本

开机时的整本记录在 `src/is.ts` 的 `initialIS()`。下面是它的形状，函数体略去，只留下查表结果会用到的条件。

```ts
{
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
        content: { type: "whq", predicate: "booking_room" },
        plan: [
          { type: "findout", content: { type: "whq", predicate: "booking_day" } },
          { type: "findout", content: { type: "whq", predicate: "booking_course" } },
          { type: "consultDB", content: { type: "whq", predicate: "booking_room" } },
        ],
      },
    ],
  },

  database: {
    // 课程是 LT2319 且星期五 → { booking_room, G212 }
    // 课程是 LT2319 且星期四或星期二 → { booking_room, J440 }
    // 其他 → null
  },

  next_moves: [],

  private: {
    agenda: [{ type: "greet", content: null }],
    plan: [],
    bel: [{ predicate: "favorite_food", argument: "pizza" }],
  },

  shared: {
    lu: undefined,
    qud: [],
    com: [],
  },
}
```

旁边还有两个「最近一次」字段，不属于 `is` 本身，和笔记本一起放在 DME 的上下文里：`latest_speaker`、`latest_moves`。它们在第一条 `SAYS` 之前是空的。

| 格子 | 大白话 | 能活多久 |
|---|---|---|
| `private.agenda` | 这一轮马上要处理的 `Action` | 每次进入听的阶段就被清空 |
| `private.plan` | 为了办成一件事排好的步骤 | 做完一步撕掉一步，可以跨轮 |
| `private.bel` | 系统知道、还没对用户说定的事实 | 一直留着，说出口之后还会复制进 `com` |
| `shared.lu` | 刚处理的那一句是谁说的、哪些 `Move` | 每来一句 `SAYS` 就盖掉 |
| `shared.qud` | 还悬着的问题，**第 0 个最急** | 有事实能回答它，就把它拿掉 |
| `shared.com` | 双方都算数的事实，**新的放在第 0 个** | 说定之后留着，查房间时就读这里 |
| `next_moves` | 这一轮准备说出口的 `Move` | 交给外面之后，下一句 `SAYS` 到来时清空 |

`qud` 和 `com` 都把最新的放在数组开头。后面写「压到最上面」就是放进下标 0。

一个短回答要能配上当前问题，种类必须对得上：`booking_day` 的种类是 `day`，`friday` 的种类也是 `day`，所以 `"friday"` 能变成 `{ predicate: "booking_day", argument: "friday" }`。已经是 `Proposition` 的答案则只要谓词相同，例如系统自己说的 `{ booking_room, G212 }` 对得上「教室在哪」。这两条判断在 `semantics.ts`。

## 一轮怎么走

DME 只有两个大阶段，来回切换。

```text
Select  看议程、计划、信念，决定 next_moves，发出 NEXT_MOVES
   │
   ▼
Update  先清空 agenda，再等一句 SAYS，改 lu / qud / com / plan / bel
   │
   ├─ 刚才是用户 → 回到 Select，轮到系统开口
   └─ 刚才是系统 → 再进入 Update，继续等
```

听的阶段内部顺序是固定的。每一步里，规则按写死的顺序试，**中了第一条就停**，不会把后面几条一起做完。能连着做的，是代码把下一次的目标又指回同一个阶段，例如查完库还可以再看计划。

1. `clear_agenda`：`agenda` 变成 `[]`。所以「下一轮还要问」必须写在 `plan` 里，不能只放在议程上。
2. 等到 `SAYS`。写入 `latest_speaker`、`latest_moves`，并把 `next_moves` 清空。再抄进 `shared.lu`。
3. 把这句并进笔记本，只中一条：
   - 用户在问：问题压进 `qud`，议程放上 `{ type: "respond", content: 那个问题 }`。
   - 系统在问：问题压进 `qud`。同一个问题已经在里面，就不再压一次。
   - 这句是回答，而且对得上 `qud[0]`：短回答配成 `Proposition`，放到 `com` 最前面。
   - 用户这句一个 `Move` 都没有：议程放上 `{ type: "icm", content: null }`。
   - 用户这句是 `{ type: "icm", content: "con*neg" }`：议程放上 `{ type: "no_contact", content: null }`。
   - 打招呼：笔记本其他格子不动。
4. 收尾问题或装计划，只中一条：
   - `com` 里已经有事实能回答 `qud[0]`：把这个问题拿掉。
   - 否则，议程第一条是 `respond`，而且 `domain.plans` 里有针对同一个问题的计划：拿掉这个 `respond`，把那份步骤整份抄进 `plan`。
5. 执行计划，可以连着做：
   - 计划第一步是 `findout`，而且 `com` 已经回答了它：撕掉这一步。
   - 计划第一步是 `consultDB`：用当前问题和整份 `com` 去查。查到了，把那条 `Proposition` 追加进 `bel`，再撕掉这一步。

选的阶段：

1. 议程和计划都空，但 `qud[0]` 还在，而且 `bel` 里有一条还没进 `com`、又能回答它的事实：议程放上 `respond`。
2. 议程是空的，计划还有下一步：把计划第一步**复制**到议程。计划先留着。
3. 看议程第一条，写成 `next_moves`：
   - `greet` → 一条打招呼的 `Move`。
   - `findout` → 一条 `ask`。计划里的这一步先不撕。
   - `respond` → 从 `bel` 找出对得上的事实，写成 `answer`。
   - `icm` → `[{ type: "icm", content: "sem*neg" }]`。计划第一步如果还是一个问题，再附上一条 `ask`。然后把这条 `icm` 从议程拿掉。
   - `no_contact` → 同样的形状，内容换成 `"con*neg"`。

发出 `NEXT_MOVES` 之后进入下一轮 Update，议程又会被清空。系统念出来的那些 `Move` 会作为 `speaker: "sys"` 的 `SAYS` 再走一遍第 2 步到第 5 步。系统因此知道自己刚刚问过什么、刚刚承诺过什么。

## 例子一：答案一开始就在信念里

对话：

```text
系统  Hello! You can ask me anything!
用户  What's your favorite food?
系统  Pizza.
```

这条路不查表，也没有计划。`bel` 里从开机就有 `{ predicate: "favorite_food", argument: "pizza" }`。

### 1. 选出打招呼

议程第一条是 `greet`。它被原样放进 `next_moves`。议程要等进入 Update 才清。

```ts
private.agenda = [{ type: "greet", content: null }]
next_moves = [{ type: "greet", content: null }]
```

外面用 `nlg` 得到 `Hello! You can ask me anything!`，再送回：

```ts
{ type: "SAYS", value: { speaker: "sys", moves: [{ type: "greet", content: null }] } }
```

### 2. 系统这句打招呼被记下来

进入 Update 时议程先被清空。`SAYS` 到达后：

```ts
latest_speaker = "sys"
latest_moves = [{ type: "greet", content: null }]
next_moves = []
private.agenda = []
shared.lu = {
  speaker: "sys",
  moves: [{ type: "greet", content: null }],
}
```

`qud`、`com`、`plan`、`bel` 都没变。说话人是系统，所以继续等，不立刻再选一句。

### 3. 用户提问

`nlu("What's your favorite food?")` 得到：

```ts
[{ type: "ask", content: { type: "whq", predicate: "favorite_food" } }]
```

并进笔记本之后：

```ts
latest_speaker = "usr"
shared.lu = {
  speaker: "usr",
  moves: [{ type: "ask", content: { type: "whq", predicate: "favorite_food" } }],
}
shared.qud = [{ type: "whq", predicate: "favorite_food" }]
private.agenda = [
  { type: "respond", content: { type: "whq", predicate: "favorite_food" } },
]
```

`domain.plans` 里没有针对 `favorite_food` 的计划，所以 `plan` 仍是 `[]`。说话人是用户，进入 Select。

### 4. 从信念里选出回答

议程第一条已经是 `respond`，`bel` 里那条 pizza 的谓词和问题相同，而且 `com` 里还没有它。于是：

```ts
next_moves = [
  {
    type: "answer",
    content: { predicate: "favorite_food", argument: "pizza" },
  },
]
```

念出来是 `Pizza.`

### 5. 系统把这句答案也写进共同事实

下一轮 Update 先把议程清空，再处理系统自己的 `SAYS`。最上面的问题还是 `favorite_food`，这句 `answer` 的谓词相同，所以事实进入 `com`，问题随之拿掉。

```ts
latest_speaker = "sys"
next_moves = []
private.agenda = []
shared.qud = []
shared.com = [{ predicate: "favorite_food", argument: "pizza" }]
shared.lu = {
  speaker: "sys",
  moves: [
    {
      type: "answer",
      content: { predicate: "favorite_food", argument: "pizza" },
    },
  ],
}
```

`bel` 里的 pizza 还在。它是系统自己的信念；`com` 里这份是双方已经说定的同一条事实。说话人是系统，停在这里等下一句。

## 例子二：先问星期和课程，再查教室

对话：

```text
系统  Hello! You can ask me anything!
用户  Where is the lecture?
系统  Which day?
用户  Friday
系统  Which course?
用户  Dialogue Systems 2
系统  The lecture is in G212.
```

打招呼和例子一的第 1、2 步相同。从用户发问开始看。此时议程是空的，计划是空的，`qud` 和 `com` 也是空的，`bel` 里只有 pizza。

### 1. 用户问教室在哪

```ts
nlu("Where is the lecture?") = [
  { type: "ask", content: { type: "whq", predicate: "booking_room" } },
]
```

先按「用户在问」写上问题和待办：

```ts
shared.lu.speaker = "usr"
shared.qud = [{ type: "whq", predicate: "booking_room" }]
private.agenda = [
  { type: "respond", content: { type: "whq", predicate: "booking_room" } },
]
```

这个问题对得上 `domain.plans` 里那条 `issue`。`respond` 被拿掉，三步计划装进来：

```ts
private.agenda = []
private.plan = [
  { type: "findout", content: { type: "whq", predicate: "booking_day" } },
  { type: "findout", content: { type: "whq", predicate: "booking_course" } },
  { type: "consultDB", content: { type: "whq", predicate: "booking_room" } },
]
```

`com` 里还没有星期，第一步撕不掉，也还不到查表。说话人是用户，去选下一句。

### 2. 系统问星期

计划第一步被复制到议程，再变成一条 `ask`。计划本身不动。

```ts
private.agenda = [
  { type: "findout", content: { type: "whq", predicate: "booking_day" } },
]
next_moves = [
  { type: "ask", content: { type: "whq", predicate: "booking_day" } },
]
private.plan = [ findout(booking_day), findout(booking_course), consultDB(booking_room) ]
```

念出来是 `Which day?`。进入 Update 时，议程上那份复制被清空。系统的 `SAYS` 再把这个问题压进 `qud`。`booking_room` 还在下面，因为教室还没回答。

```ts
latest_speaker = "sys"
next_moves = []
private.agenda = []
shared.qud = [
  { type: "whq", predicate: "booking_day" },
  { type: "whq", predicate: "booking_room" },
]
shared.com = []
private.plan = [ findout(booking_day), findout(booking_course), consultDB(booking_room) ]
```

说话人是系统，继续等。计划第一步仍是「弄清星期」。

### 3. 用户回答 Friday

```ts
nlu("Friday") = [{ type: "answer", content: "friday" }]
```

`qud[0]` 是 `booking_day`，种类是 `day`；`friday` 的种类也是 `day`。短回答因此配成一条事实，放到 `com` 最前面：

```ts
shared.lu = {
  speaker: "usr",
  moves: [{ type: "answer", content: "friday" }],
}
shared.com = [{ predicate: "booking_day", argument: "friday" }]
```

这条事实回答了最上面的问题，`booking_day` 从 `qud` 拿掉。计划第一步也是在找它，于是撕掉。下一步是找课程，`com` 里还没有课程，停在这里。

```ts
shared.qud = [{ type: "whq", predicate: "booking_room" }]
private.plan = [
  { type: "findout", content: { type: "whq", predicate: "booking_course" } },
  { type: "consultDB", content: { type: "whq", predicate: "booking_room" } },
]
private.agenda = []
```

### 4. 系统问课程

和问星期是同一套动作：复制计划第一步，变成 `ask`，念出 `Which course?`。系统这句回到笔记本之后：

```ts
latest_speaker = "sys"
shared.qud = [
  { type: "whq", predicate: "booking_course" },
  { type: "whq", predicate: "booking_room" },
]
shared.com = [{ predicate: "booking_day", argument: "friday" }]
private.plan = [ findout(booking_course), consultDB(booking_room) ]
private.agenda = []
```

### 5. 用户回答课程，系统在同一轮里查到教室

```ts
nlu("Dialogue Systems 2") = [{ type: "answer", content: "LT2319" }]
```

`LT2319` 的种类是 `course`，对得上 `booking_course`。

```ts
shared.com = [
  { predicate: "booking_course", argument: "LT2319" },
  { predicate: "booking_day", argument: "friday" },
]
shared.qud = [{ type: "whq", predicate: "booking_room" }]
```

计划第一步 `findout(booking_course)` 被撕掉，第一步变成 `consultDB`。查表函数拿到的就是上面这份 `com`：课程 `LT2319`、星期五，返回 `{ booking_room, G212 }`。这条事实先放进 `bel`，还不进 `com`，因为系统还没说出口。计划随之走完。

```ts
private.plan = []
private.bel = [
  { predicate: "favorite_food", argument: "pizza" },
  { predicate: "booking_room", argument: "G212" },
]
shared.com = [
  { predicate: "booking_course", argument: "LT2319" },
  { predicate: "booking_day", argument: "friday" },
]
shared.qud = [{ type: "whq", predicate: "booking_room" }]
```

查表这一步没有对应的英文句子。它发生在用户答完课程之后、系统开口之前。

### 6. 系统说出教室

议程和计划现在都空，`qud` 最上面仍是教室，`bel` 里有一条还没进 `com` 的 `{ booking_room, G212 }`。Select 先放上 `respond`，再把它写成回答：

```ts
next_moves = [
  {
    type: "answer",
    content: { predicate: "booking_room", argument: "G212" },
  },
]
```

念出来是 `The lecture is in G212.`

系统这句 `SAYS` 回来后，答案对得上 `qud[0]`，于是复制进 `com`，问题拿掉。

```ts
latest_speaker = "sys"
next_moves = []
private.agenda = []
private.plan = []
private.bel = [
  { predicate: "favorite_food", argument: "pizza" },
  { predicate: "booking_room", argument: "G212" },
]
shared.qud = []
shared.com = [
  { predicate: "booking_room", argument: "G212" },
  { predicate: "booking_course", argument: "LT2319" },
  { predicate: "booking_day", argument: "friday" },
]
```

对话停在等下一句。如果用户说的是 `Thursday` 或 `Tuesday`，第 5 步查到的是 `{ booking_room, J440 }`，念出来是 `The lecture is in J440.` 其余格子的变化相同。

## 例子三：没听懂，并把还开着的问题再说一遍

接在例子二第 2 步之后。系统已经问过 `Which day?`，笔记本是：

```ts
private.agenda = []
private.plan = [ findout(booking_day), findout(booking_course), consultDB(booking_room) ]
shared.qud = [
  { type: "whq", predicate: "booking_day" },
  { type: "whq", predicate: "booking_room" },
]
shared.com = []
```

用户说 `bla bla`。这句不在 `nlu` 的表里，所以得到空列表：

```ts
{ type: "SAYS", value: { speaker: "usr", moves: [] } }
```

空的用户话语被记成一条修复待办：

```ts
shared.lu = { speaker: "usr", moves: [] }
private.agenda = [{ type: "icm", content: null }]
```

`qud` 和 `plan` 都不动。Select 看到议程是 `icm`，而计划第一步仍是一个问题，于是一次说出两句：

```ts
next_moves = [
  { type: "icm", content: "sem*neg" },
  { type: "ask", content: { type: "whq", predicate: "booking_day" } },
]
private.agenda = []
```

念出来是 `Sorry, I didn't understand. Which day?`

系统这句回到笔记本时，`booking_day` 已经在 `qud` 里，不会再压一次。计划也还在。用户接下来照常说 `Friday`，就接回例子二的第 3 步。

如果这句废话发生在打招呼之后、任何问题之前，计划是空的，`next_moves` 就只有道歉那一条，念出来是 `Sorry, I didn't understand.`

没听到声音是同一种形状。测试里用句子 `(silence)`，送进去的 `Move` 是 `{ type: "icm", content: "con*neg" }`。议程上放的是 `no_contact`，说出去的是 `{ type: "icm", content: "con*neg" }`，英文是 `Are you there?`。当时若还有一个开着的 `findout`，后面同样再附上那条 `ask`，例如 `Are you there? Which day?`

## 一句对照

| 刚发生的事 | 笔记本变成 |
|---|---|
| 一句英文被听懂 | 一个 `Move[]`，装进 `SAYS`，再写入 `lu` |
| 用户提出一个问题 | `qud` 最上面多这个 `Question`，议程多一个 `respond` |
| 这个问题有计划 | 议程里的 `respond` 去掉，`plan` 换成那几步 `Action` |
| 该向用户提问 | `next_moves` 变成一条 `ask`；`plan` 里对应的 `findout` 先留着 |
| 用户的短回答种类对得上 | `com` 最前面多一条 `Proposition`，`qud` 弹出这个问题，`plan` 撕掉对应的 `findout` |
| 计划走到查表 | `bel` 多一条 `Proposition`，`plan` 里的 `consultDB` 撕掉。此时还没有新的英文 |
| 信念能回答还悬着的问题 | `next_moves` 变成一条 `answer` |
| 系统把答案说出去 | 同一条 `Proposition` 再进入 `com`，`qud` 弹出 |
| 一句都没听懂 | 议程放 `icm`；`next_moves` 先是道歉，计划里还有问题时再加一条 `ask` |
| 没听到声音 | 议程放 `no_contact`；说出去的 `icm` 内容是 `"con*neg"` |

`domain` 和 `database` 在这些步骤里都不被改写。要换教室规则，改 `is.ts` 里的计划和 `consultDB`。要换哪句英文对应哪个 `Move`，改 `nlug.ts`。要换「什么时候写哪一格」，改 `rules.ts`。`dme.ts` 只决定上面第 1 步到第 5 步的试法顺序。
