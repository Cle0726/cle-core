/**
 * Pure data catalogs, layout tiling, icon maps, question-stem parsers, and
 * demonstration fallback helpers for the native Study Desk shell
 * (migrated from `laolao-study-desk.js`).
 */

export interface SyllabusChapter {
  readonly k: string;
  readonly t: string;
  readonly items: readonly string[];
  readonly lv: readonly number[];
}

export interface SyllabusSubject {
  readonly id: string;
  readonly name: string;
  readonly score: number;
  readonly chapters: readonly SyllabusChapter[];
}

export interface DemoQuestion {
  readonly id: string;
  readonly k: string;
  readonly t: string;
  readonly q: string;
  readonly o: readonly string[];
  readonly a: string;
  readonly x: string;
}

export interface StudyDeskMockCatalog {
  readonly syllabus: readonly SyllabusSubject[];
  readonly questions: readonly DemoQuestion[];
}

export const STUDY_DESK_MOCK_DATA: StudyDeskMockCatalog = {
  syllabus: [
    {
      id: "ee",
      name: "电工电子",
      score: 100,
      chapters: [
        {
          k: "ee1",
          t: "电路基本概念",
          items: ["电流、电压、电位、电功率；理想电压源与电流源", "万用表测电阻、电压、电流"],
          lv: [1, 2],
        },
        {
          k: "ee2",
          t: "直流电路",
          items: ["戴维南定理、叠加定理", "KVL、KCL", "电阻串联、并联分析"],
          lv: [1, 2, 2],
        },
        {
          k: "ee3",
          t: "单相正弦交流电路",
          items: ["正弦量三要素", "电容、电感伏安关系", "容抗、感抗", "正弦波形分析"],
          lv: [1, 1, 1, 2],
        },
        {
          k: "ee4",
          t: "动态电路",
          items: ["RC、RL 充放电规律", "时间常数", "换路定律"],
          lv: [1, 1, 2],
        },
        {
          k: "ee5",
          t: "二极管与直流稳压电源",
          items: ["半导体与二极管基础", "二极管测量", "二极管简单应用电路", "线性直流稳压电源分析"],
          lv: [1, 2, 2, 2],
        },
        {
          k: "ee6",
          t: "三极管电路",
          items: ["三极管基础", "三极管测量", "开关电路、共射/共集放大电路分析"],
          lv: [1, 2, 2],
        },
        {
          k: "ee7",
          t: "运算放大器电路",
          items: ["运放基础", "电压比较器（非线性）", "同相/反相/加法/减法/差动（线性）"],
          lv: [1, 2, 2],
        },
        { k: "ee8", t: "逻辑代数与门电路", items: ["逻辑代数基础", "逻辑门电路"], lv: [1, 1] },
        {
          k: "ee9",
          t: "组合逻辑电路",
          items: ["简单组合逻辑电路分析", "简单组合逻辑电路设计"],
          lv: [2, 2],
        },
        {
          k: "ee10",
          t: "时序逻辑电路",
          items: ["RS、JK、D 触发器", "简单时序逻辑电路分析"],
          lv: [1, 2],
        },
      ],
    },
    {
      id: "c",
      name: "C语言",
      score: 100,
      chapters: [
        {
          k: "c1",
          t: "程序设计和 C 语言",
          items: ["程序与语言", "C 语言概述", "C 程序结构", "运行步骤：编辑→编译→连接→运行"],
          lv: [1, 1, 2, 2],
        },
        {
          k: "c2",
          t: "数据类型及运算",
          items: ["常量与变量", "整型/字符型/浮点型", "类型转换"],
          lv: [1, 2, 2],
        },
        {
          k: "c3",
          t: "顺序程序设计",
          items: ["运算符与表达式", "基本语句", "输入输出 printf/scanf"],
          lv: [2, 2, 2],
        },
        {
          k: "c4",
          t: "选择结构",
          items: ["关系运算", "逻辑运算", "if 语句", "条件运算符 ?:", "switch 语句"],
          lv: [2, 2, 2, 1, 2],
        },
        {
          k: "c5",
          t: "循环结构",
          items: ["三种循环异同", "while / do-while / for", "循环嵌套", "break 与 continue"],
          lv: [1, 2, 1, 2],
        },
        { k: "c6", t: "数组", items: ["一维数组", "二维数组", "字符数组"], lv: [2, 2, 1] },
        {
          k: "c7",
          t: "函数",
          items: [
            "定义与调用",
            "函数声明与原型",
            "嵌套与递归",
            "数组作函数参数",
            "局部/全局变量",
            "编译预处理",
          ],
          lv: [2, 2, 1, 2, 1, 1],
        },
        {
          k: "c8",
          t: "指针",
          items: ["指针变量定义与引用", "指针引用数组", "指针引用字符串", "指向函数的指针"],
          lv: [2, 2, 1, 1],
        },
        {
          k: "c9",
          t: "结构体/共用体/枚举",
          items: ["结构体变量", "结构体数组", "共用体", "枚举"],
          lv: [1, 1, 1, 1],
        },
        {
          k: "c10",
          t: "文件",
          items: ["文件定义与分类", "fopen / fclose", "顺序读写", "随机读写 fseek"],
          lv: [1, 1, 1, 1],
        },
      ],
    },
    {
      id: "net",
      name: "计算机网络",
      score: 100,
      chapters: [
        {
          k: "net1",
          t: "计算机网络概述",
          items: [
            "发展过程",
            "概念、分类、组成",
            "电路交换、存储转发包交换",
            "协议、层次、接口",
            "OSI、TCP/IP 各层功能",
          ],
          lv: [1, 1, 2, 2, 2],
        },
        {
          k: "net2",
          t: "物理层",
          items: ["物理层基本概念", "数据通信基本概念", "传输介质", "数据编码", "多路复用"],
          lv: [2, 1, 1, 1, 2],
        },
        {
          k: "net3",
          t: "数据链路层",
          items: [
            "差错控制",
            "交换机原理",
            "VLAN 原理",
            "ARP",
            "链路层功能与服务",
            "CSMA/CD",
            "二层交换机基本配置",
          ],
          lv: [1, 1, 1, 2, 2, 2, 2],
        },
        {
          k: "net4",
          t: "网络层",
          items: [
            "路由器原理",
            "NAT、ICMP",
            "RIP、OSPF",
            "网络层功能",
            "IP 协议、IPv4 与 IPv6",
            "IP 分类、子网掩码与子网划分",
            "ping、traceroute",
            "路由器/三层交换机端口地址与路由配置",
          ],
          lv: [1, 1, 1, 2, 2, 2, 2, 2],
        },
        {
          k: "net5",
          t: "传输层",
          items: ["传输层功能", "连接管理（三次握手/四次挥手）", "UDP、TCP", "拥塞控制与流量控制"],
          lv: [2, 2, 2, 1],
        },
        {
          k: "net6",
          t: "应用层",
          items: ["DNS", "WWW", "FTP", "电子邮件", "DHCP", "常用服务端口"],
          lv: [2, 2, 1, 1, 1, 2],
        },
      ],
    },
    {
      id: "math",
      name: "高数",
      score: 150,
      chapters: [
        {
          k: "m1",
          t: "函数、极限与连续",
          items: [
            "定义域、函数性质、反函数、复合函数",
            "求极限方法、两个重要极限",
            "无穷小比较与等价代换",
            "连续性与间断点",
            "闭区间连续函数性质",
          ],
          lv: [2, 2, 2, 2, 1],
        },
        {
          k: "m2",
          t: "导数与微分",
          items: [
            "导数定义、可导与连续",
            "切线与法线",
            "求导法则、复合函数求导",
            "隐函数、对数、参数方程求导",
            "高阶导数",
            "微分",
          ],
          lv: [2, 2, 2, 2, 2, 2],
        },
        {
          k: "m3",
          t: "导数的应用",
          items: ["中值定理", "洛必达法则", "单调性", "极值、最值", "凹凸性与拐点"],
          lv: [1, 2, 2, 2, 2],
        },
        {
          k: "m4",
          t: "一元函数积分学",
          items: [
            "不定积分与基本公式",
            "换元法、分部积分",
            "定积分性质与几何意义",
            "变上限积分求导、牛顿-莱布尼茨",
            "广义积分",
            "定积分应用（面积/体积）",
          ],
          lv: [2, 2, 2, 2, 2, 2],
        },
        {
          k: "m5",
          t: "常微分方程",
          items: [
            "阶、通解、特解",
            "可分离变量、一阶线性",
            "降阶法",
            "二阶线性方程解的结构",
            "二阶常系数齐次",
            "二阶常系数非齐次",
          ],
          lv: [2, 2, 2, 1, 2, 1],
        },
      ],
    },
    {
      id: "en",
      name: "英语",
      score: 150,
      chapters: [
        {
          k: "e1",
          t: "词汇和语法（40 分）",
          items: ["3000 词 + 500 短语", "句子结构、时态、语态等语法"],
          lv: [2, 2],
        },
        {
          k: "e2",
          t: "阅读理解（60 分）",
          items: ["主旨大意", "细节信息", "判断推论", "猜词义", "作者观点与意图"],
          lv: [2, 2, 2, 2, 2],
        },
        {
          k: "e3",
          t: "英译汉选择（24 分）",
          items: ["识别核心词汇与基础语法", "正确理解句意"],
          lv: [2, 2],
        },
        {
          k: "e4",
          t: "汉译英（8 分）",
          items: ["恰当词汇与搭配", "正确语法框架", "结构清晰、连贯"],
          lv: [2, 2, 2],
        },
        { k: "e5", t: "应用文写作（18 分）", items: ["不少于 80 词，文体规范"], lv: [2] },
      ],
    },
  ],
  questions: [
    {
      id: "c5-74",
      k: "c5",
      t: "single",
      q: "关于 do-while 循环，正确的说法是",
      o: ["循环体可能一次也不执行", "循环体至少执行一次", "不能用 break 退出", "与 while 完全相同"],
      a: "B",
      x: "do-while 先执行后判断；while 和 for 先判断后执行。",
    },
    {
      id: "c5-75",
      k: "c5",
      t: "single",
      q: "for (i = 0; i < 10; i += 3) 循环体执行的次数是",
      o: ["3", "4", "10", "9"],
      a: "B",
      x: "i 依次为 0、3、6、9，共 4 次。",
    },
    {
      id: "c5-76",
      k: "c5",
      t: "single",
      q: "以下程序段执行后 s 的值为\n\nint i, s = 0;\nfor (i = 1; i <= 5; i++) {\n  if (i % 2 == 0) continue;\n  s += i;\n}",
      o: ["15", "9", "6", "5"],
      a: "B",
      x: "continue 跳过偶数，s = 1 + 3 + 5 = 9。",
    },
    {
      id: "c5-77",
      k: "c5",
      t: "single",
      q: 'for (int i = 0; i < 5; i++) { if (i == 2) continue; printf("%d ", i); } 的输出是',
      o: ["0 1 3 4", "0 1 2 3 4", "0 1 2", "0 1"],
      a: "A",
      x: "continue 只跳过本次，break 才会结束整个循环（输出 0 1）。",
    },
    {
      id: "c6-78",
      k: "c6",
      t: "single",
      q: "若有定义 int a[10]; 则数组元素下标的合法范围是",
      o: ["1~10", "0~9", "0~10", "1~9"],
      a: "B",
      x: "C 数组下标从 0 开始，最大为长度减 1。",
    },
    {
      id: "c6-79",
      k: "c6",
      t: "single",
      q: '定义 char s[] = "hello"; 则 sizeof(s) 的值为',
      o: ["5", "6", "4", "10"],
      a: "B",
      x: "字符串末尾自动加 '\\0'，占 6 字节；strlen(s) 才是 5。",
    },
  ],
};

export const STUDY_DESK_CHAPTERS: ReadonlyMap<string, string> = new Map(
  STUDY_DESK_MOCK_DATA.syllabus.flatMap((subject) =>
    subject.chapters.map((chapter) => [chapter.k, chapter.t] as const),
  ),
);

export const PLAYING_VIEWS = ["drill", "stage", "gameguard", "gameexam", "gamepracset"] as const;

export const GAME_PAGE_VIEWS = [
  "gamepractice",
  "gamemap",
  "gamehunt",
  "gameshop",
  "gamegacha",
  "gamewardrobe",
  "gamecodex",
  "gameexam",
] as const;

export const BACK_VIEW_NAMES: Readonly<Record<string, string>> = Object.freeze({
  gamepractice: "回题库",
  gamepracset: "回刷题",
  gamemap: "回地图",
  gamehunt: "回讨伐",
  gameshop: "回商店",
  gamegacha: "回扭蛋",
  gamewardrobe: "回衣橱",
  gamecodex: "回图鉴",
  gameexam: "回考场",
  notes: "回笔记本",
  vocab: "回生词本",
  stage: "回舞台",
  board: "回看板",
  library: "回书架",
  drill: "回背一背",
  gameguard: "回守关",
});

export const STUDY_DESK_HINT_TEXT = "先把题目里的已知条件圈出来，再一步步推；拿不准的选项先排除。";

export const ICON_ALIAS: Readonly<Record<string, string>> = Object.freeze({
  today: "house",
  stage: "pencil-line",
  board: "chart-line",
  notes: "notebook-text",
  vocab: "book-a",
  chat: "message-square",
  arrow: "arrow-right",
  back: "arrow-left",
});

export const NOTE_ICONS: Readonly<Record<string, string>> = Object.freeze({
  // Lucide 0.460.0 message-square, matching the legacy split control.
  "message-square": '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  inbox:
    '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11Z"/>',
  "book-open":
    '<path d="M12 7v14"/><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/>',
  "pen-line": '<path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  code: '<path d="m16 18 6-6-6-6M8 6l-6 6 6 6"/>',
  network:
    '<rect x="16" y="16" width="6" height="6" rx="1"/><rect x="2" y="16" width="6" height="6" rx="1"/><rect x="9" y="2" width="6" height="6" rx="1"/><path d="M5 16v-4h14v4M12 12V8"/>',
  sigma: '<path d="M18 7V4H6l6 8-6 8h12v-3"/>',
  zap: '<path d="m13 2-3 8h9L8 22l3-8H2L13 2Z"/>',
  "arrow-right-left": '<path d="m16 3 4 4-4 4M20 7H4m4 14-4-4 4-4M4 17h16"/>',
  "notebook-pen":
    '<path d="M13.4 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7.4M2 6h4M2 10h4M2 14h4M2 18h4"/><path d="m17.5 2.5 4 4-9 9-5 1 1-5Z"/>',
  ellipsis:
    '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
  "chevron-down": '<path d="m6 9 6 6 6-6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  sparkles:
    '<path d="m12 3 1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2L12 3Z"/><path d="M20 2v4M18 4h4M4 17v4M2 19h4"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
  list: '<path d="M3 12h.01M3 18h.01M3 6h.01M8 12h13M8 18h13M8 6h13"/>',
  "layout-grid":
    '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/>',
  "undo-2":
    '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5 5.5 5.5 0 0 1-5.5 5.5H11"/>',
  // Desk Lucide 0.460.0 subset from the legacy vendor, bundled natively so
  // the mode brand and other core controls do not depend on the old script.
  "arrow-left": '<path d="m12 19-7-7 7-7" /><path d="M19 12H5" />',
  "arrow-right": '<path d="M5 12h14" /><path d="m12 5 7 7-7 7" />',
  "arrow-up": '<path d="m5 12 7-7 7 7" /><path d="M12 19V5" />',
  "book-a":
    '<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20" /><path d="m8 13 4-7 4 7" /><path d="M9.1 11h5.7" />',
  calendar:
    '<path d="M8 2v4" /><path d="M16 2v4" /><rect width="18" height="18" x="3" y="4" rx="2" /><path d="M3 10h18" />',
  "calendar-check":
    '<path d="M8 2v4" /><path d="M16 2v4" /><rect width="18" height="18" x="3" y="4" rx="2" /><path d="M3 10h18" /><path d="m9 16 2 2 4-4" />',
  "chart-line": '<path d="M3 3v16a2 2 0 0 0 2 2h16" /><path d="m19 9-5 5-4-4-3 3" />',
  check: '<path d="M20 6 9 17l-5-5" />',
  "chevron-left": '<path d="m15 18-6-6 6-6" />',
  "chevron-right": '<path d="m9 18 6-6-6-6" />',
  "circle-check": '<circle cx="12" cy="12" r="10" /><path d="m9 12 2 2 4-4" />',
  "circle-dot": '<circle cx="12" cy="12" r="10" /><circle cx="12" cy="12" r="1" />',
  "circle-play": '<circle cx="12" cy="12" r="10" /><polygon points="10 8 16 12 10 16 10 8" />',
  eye: '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" /><circle cx="12" cy="12" r="3" />',
  "file-text":
    '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" /><path d="M14 2v4a2 2 0 0 0 2 2h4" /><path d="M10 9H8" /><path d="M16 13H8" /><path d="M16 17H8" />',
  "file-x":
    '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" /><path d="M14 2v4a2 2 0 0 0 2 2h4" /><path d="m14.5 12.5-5 5" /><path d="m9.5 12.5 5 5" />',
  "flask-conical":
    '<path d="M10 2v7.527a2 2 0 0 1-.211.896L4.72 20.55a1 1 0 0 0 .9 1.45h12.76a1 1 0 0 0 .9-1.45l-5.069-10.127A2 2 0 0 1 14 9.527V2" /><path d="M8.5 2h7" /><path d="M7 16h10" />',
  "folder-open":
    '<path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2" />',
  "hard-drive":
    '<line x1="22" x2="2" y1="12" y2="12" /><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" /><line x1="6" x2="6.01" y1="16" y2="16" /><line x1="10" x2="10.01" y1="16" y2="16" />',
  house:
    '<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8" /><path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />',
  library: '<path d="m16 6 4 14" /><path d="M12 6v14" /><path d="M8 8v12" /><path d="M4 4v16" />',
  lightbulb:
    '<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5" /><path d="M9 18h6" /><path d="M10 22h4" />',
  "loader-circle": '<path d="M21 12a9 9 0 1 1-6.219-8.56" />',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />',
  "notebook-text":
    '<path d="M2 6h4" /><path d="M2 10h4" /><path d="M2 14h4" /><path d="M2 18h4" /><rect width="16" height="20" x="4" y="2" rx="2" /><path d="M9.5 8h5" /><path d="M9.5 12H16" /><path d="M9.5 16H14" />',
  pause:
    '<rect x="14" y="4" width="4" height="16" rx="1" /><rect x="6" y="4" width="4" height="16" rx="1" />',
  "pencil-line":
    '<path d="M12 20h9" /><path d="M16.376 3.622a1 1 0 0 1 3.002 3.002L7.368 18.635a2 2 0 0 1-.855.506l-2.872.838a.5.5 0 0 1-.62-.62l.838-2.872a2 2 0 0 1 .506-.854z" /><path d="m15 5 3 3" />',
  play: '<polygon points="6 3 20 12 6 21 6 3" />',
  "refresh-cw":
    '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" /><path d="M21 3v5h-5" /><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" /><path d="M8 16H3v5" />',
  "rotate-ccw":
    '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" /><path d="M3 3v5h5" />',
  "rotate-cw":
    '<path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" /><path d="M21 3v5h-5" />',
  route:
    '<circle cx="6" cy="19" r="3" /><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15" /><circle cx="18" cy="5" r="3" />',
  search: '<circle cx="11" cy="11" r="8" /><path d="m21 21-4.3-4.3" />',
  star: '<path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z" />',
  sun: '<circle cx="12" cy="12" r="4" /><path d="M12 2v2" /><path d="M12 20v2" /><path d="m4.93 4.93 1.41 1.41" /><path d="m17.66 17.66 1.41 1.41" /><path d="M2 12h2" /><path d="M20 12h2" /><path d="m6.34 17.66-1.41 1.41" /><path d="m19.07 4.93-1.41 1.41" />',
  "trash-2":
    '<path d="M3 6h18" /><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" /><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" /><line x1="10" x2="10" y1="11" y2="17" /><line x1="14" x2="14" y1="11" y2="17" />',
  "triangle-alert":
    '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" /><path d="M12 9v4" /><path d="M12 17h.01" />',
  usb: '<circle cx="10" cy="7" r="1" /><circle cx="4" cy="20" r="1" /><path d="M4.7 19.3 19 5" /><path d="m21 3-3 1 2 2Z" /><path d="M9.26 7.68 5 12l2 5" /><path d="m10 14 5 2 3.5-3.5" /><path d="m18 12 1-1 1 1-1 1Z" />',
  "volume-2":
    '<path d="M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z" /><path d="M16 9a5 5 0 0 1 0 6" /><path d="M19.364 18.364a9 9 0 0 0 0-12.728" />',
  x: '<path d="M18 6 6 18" /><path d="m6 6 12 12" />',
  "zoom-in":
    '<circle cx="11" cy="11" r="8" /><line x1="21" x2="16.65" y1="21" y2="16.65" /><line x1="11" x2="11" y1="8" y2="14" /><line x1="8" x2="14" y1="11" y2="11" />',
  "zoom-out":
    '<circle cx="11" cy="11" r="8" /><line x1="21" x2="16.65" y1="21" y2="16.65" /><line x1="8" x2="14" y1="11" y2="11" />',
  pencil:
    '<path d="M16.376 3.622a1 1 0 0 1 3.002 3.002L7.368 18.635a2 2 0 0 1-.855.506l-2.872.838a.5.5 0 0 1-.62-.62l.838-2.872a2 2 0 0 1 .506-.854z" /><path d="m15 5 3 3" />',
});

export const ICON_SIZES: Readonly<Record<string, readonly [number, number]>> = Object.freeze({
  xs: [14, 2],
  sm: [16, 1.75],
  md: [20, 1.6],
  lg: [24, 1.5],
});

export const HAND_ICONS: Readonly<Record<string, string>> = Object.freeze({
  today:
    '<path d="M6.2 7.4c5.3-.4 10.4-.5 15.6.1.4 5 .5 10 .1 15-5.2.4-10.4.5-15.7 0-.4-5.1-.4-10.1 0-15.1z"/><path d="M6.4 11.6c5.1-.2 10.3-.2 15.4 0M10 5v4M18 5v4"/><path d="M11.4 16.7l2 2 3.6-4.2"/>',
  stage:
    '<path d="M17.8 5.6l4.6 4.6-11.6 11.7-5.4 1 .9-5.5z"/><path d="M15.6 7.9l4.5 4.5M7.1 17.6l3.3 3.3"/>',
  board:
    '<path d="M4.8 21.6c6.2.3 12.4.3 18.6-.1"/><path d="M6 17.4l4.6-5 3.8 3 6.4-7.6"/><path d="M17.6 7.6l3.3.2.1 3.2"/><path d="M5.4 21.4v-2M9.4 21.6v-1.5M13.4 21.6v-2M17.4 21.6v-1.5M21.4 21.5v-2"/>',
  library:
    '<path d="M5.6 6.2h4.6v16.2H5.6zM10.2 8.4h4.2v14H10.2z"/><path d="M15.4 8.8l4.1-1.1 3.9 14.1-4.1 1.1z"/><path d="M5.6 10h4.6M10.2 12h4.2"/>',
  notes:
    '<path d="M8 5.2c4.9-.2 9.7-.2 14.4.2.3 5.8.3 11.6-.1 17.4-4.8.3-9.6.3-14.3 0z"/><path d="M5.4 8.6h4.4M5.4 13.6h4.4M5.4 18.6h4.4"/><path d="M12.6 10.4h6M12.6 14.4h6M12.6 18.4h3.6"/>',
  vocab:
    '<path d="M4.8 9.4l14.7-3.3 2.9 12.6-14.7 3.3z"/><path d="M9.6 16.4l2.3-6.6 3.4 5.8M10.4 14.3l3.8-.9"/><path d="M22.4 10.8l1.6 7"/>',
  chat: '<path d="M5.4 6.4c5.8-.5 11.5-.5 17.2 0 .4 3.9.4 7.7 0 11.5-3.6.3-7.2.4-10.8.3l-4.6 3.7.4-3.9c-.8-.1-1.5-.1-2.2-.2-.4-3.8-.4-7.6 0-11.4z"/><path d="M10 11h8.2M10 14.4h5"/>',
  moon: '<path d="M22.4 17A9.4 9.4 0 0111 5.2a9.4 9.4 0 1011.4 11.8z"/>',
  sun: '<path d="M14 9.2c2.7-.1 4.9 2 4.9 4.8s-2.1 4.9-4.8 4.9-4.9-2.2-4.9-4.9 2.1-4.7 4.8-4.8z"/><path d="M14 3.6v2.2M14 22.2v2.2M3.6 14h2.2M22.2 14h2.2M6.6 6.6l1.6 1.6M19.8 19.8l1.6 1.6M6.6 21.4l1.6-1.6M19.8 8.2l1.6-1.6"/>',
  box: '<path d="M5.2 5.6c5.9-.4 11.8-.4 17.7.1.4 5.6.4 11.1-.1 16.6-5.9.4-11.8.4-17.6 0-.4-5.6-.4-11.1 0-16.7z"/>',
  pencil: '<path d="M18 5.4l4.6 4.6-11.6 11.6-5.5.9.9-5.5z"/><path d="M15.7 7.7l4.6 4.6"/>',
});

export interface WorkspacePaneRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TileablePane {
  view: string;
  rect?: WorkspacePaneRect;
}

export function tileWorkspacePanes(workspace: { panes: TileablePane[]; tiled: boolean }): void {
  const chat = workspace.panes.filter((p) => p.view === "deskchat");
  const pages = workspace.panes.filter((p) => p.view !== "deskchat");
  const chatW = chat.length && pages.length ? 0.27 : 0;
  const gap = chatW ? 0.012 : 0;
  const each = pages.length ? (1 - chatW - gap) / pages.length : 0;
  pages.forEach((p, idx) => {
    p.rect = { x: idx * each, y: 0, w: each, h: 1 };
  });
  chat.forEach((p) => {
    p.rect = pages.length ? { x: 1 - chatW, y: 0, w: chatW, h: 1 } : { x: 0, y: 0, w: 1, h: 1 };
  });
  workspace.tiled = true;
}

export function getBackViewName(view: string | undefined, hasGameLayer = false): string {
  if (!view || view === "today") {
    return hasGameLayer ? "回营地" : "回今日";
  }
  return BACK_VIEW_NAMES[view] ?? "返回";
}

export function getBackViewOf(state: { view?: string; returnView?: string } | undefined): string {
  const isPlaying = Boolean(
    state?.view && (PLAYING_VIEWS as readonly string[]).includes(state.view),
  );
  const target = isPlaying ? state?.returnView : "";
  return target && target !== state?.view ? target : "today";
}

export function resolveSubjectIdForChapter(
  chapterKey: string,
  subjects?: readonly { id: string; chapters: readonly { k: string }[] }[],
): string {
  const matched = subjects?.find((s) => s.chapters.some((ch) => ch.k === chapterKey))?.id;
  if (matched) {
    return matched;
  }
  if (chapterKey.startsWith("ee")) {
    return "ee";
  }
  if (chapterKey.startsWith("net")) {
    return "net";
  }
  if (chapterKey.startsWith("c")) {
    return "c";
  }
  if (chapterKey.startsWith("e")) {
    return "en";
  }
  if (chapterKey.startsWith("m")) {
    return "math";
  }
  return "";
}

export function normalizeAnswerIds(answer: unknown): string[] {
  return Array.isArray(answer)
    ? answer.map(String)
    : String(answer ?? "")
        .split(/[,，\s]+/)
        .filter(Boolean);
}

export function resolveOptionId(
  option: string | { id?: string; label?: string; text?: string },
  index: number,
): string {
  if (typeof option === "object" && option !== null) {
    return String(option.id || "ABCD"[index] || index + 1);
  }
  return "ABCDEFGHIJKLMNOPQRSTUVWXYZ"[index] ?? String(index + 1);
}

export function parseQuestionStemParts(question: { q?: string; kind?: string }): {
  stem: string;
  code: string;
  part: string;
  judge: boolean;
} {
  let body = String(question.q ?? "");
  let part = "";
  if (question.kind === "blank" && body.includes("\n\n")) {
    const at = body.lastIndexOf("\n\n");
    part = body.slice(at + 2).trim();
    body = body.slice(0, at);
  }
  const [initialStem, ...rest] = body.split("\n\n");
  let stem = initialStem;
  let code = rest.join("\n\n");
  if (!code && stem.includes("\n")) {
    const [first, ...lines] = stem.split("\n");
    if (/[;{}#]/.test(lines.join("\n"))) {
      stem = first;
      code = lines.join("\n");
    }
  }
  const judge = question.kind === "single" && /^判断[：:]/.test(stem);
  return {
    stem: judge ? stem.replace(/^判断[：:]\s*/, "") : stem,
    code,
    part,
    judge,
  };
}

export function formatQuestionFeedback(
  stage: { hintUsed?: boolean; confidence?: number | null },
  result: { correct?: boolean; independent?: boolean; lit?: boolean; answer?: unknown },
  question: {
    kind?: string;
    o?: readonly (string | { id?: string })[];
    optionIds?: readonly string[];
  },
): string {
  const optionNumber = (id: string): string => {
    const ids = question.optionIds ?? (question.o ?? []).map((o, i) => resolveOptionId(o, i));
    const idx = ids.indexOf(id);
    return idx < 0 ? id : String(idx + 1);
  };
  if (!result.correct) {
    return question.kind === "blank"
      ? `差一点，答案是 ${String(result.answer ?? "")}。`
      : `差一点，正确的是第 ${normalizeAnswerIds(result.answer).map(optionNumber).join("、")} 项。明天不看提示再做一次。`;
  }
  if (result.independent) {
    return result.lit ? "对，而且你很确定，这个考点亮一格。" : "对，而且你很确定。";
  }
  if (stage.hintUsed) {
    return "对了。这次看过提示，明天不看提示再试一次。";
  }
  if (stage.confidence == null) {
    return "对了！下次选一下把握度，我才知道你是不是真的会了。";
  }
  return "对了。你说还没把握，先记作待确认，明天再考你一次。";
}

export function buildMockTodayData(now: Date = new Date()): Record<string, unknown> {
  const subjects = STUDY_DESK_MOCK_DATA.syllabus.map((subject) => ({
    ...subject,
    chapters: subject.chapters.map((chapter) => ({
      ...chapter,
      items: chapter.items.map((text, i) => ({
        i,
        text,
        state: "none",
        evidence: { attempts: 0, correct: 0, lastAt: 0 },
      })),
    })),
  }));
  return {
    date: new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(now),
    studyDay: 1,
    exams: [
      { id: "pretco-b", name: "英语 B 级", date: null, daysLeft: null },
      { id: "zsb", name: "专升本", date: null, daysLeft: null },
    ],
    streak: { current: 0 },
    goals: { minutes: 30, questions: 20 },
    progress: { minutes: 0, questions: 0, reviews: 0 },
    focus: {
      kind: "set",
      title: "C 语言 · 循环结构",
      subtitle: "6 道题，约 12 分钟。先自己判断，再一起核对。",
      payload: { chapter: "c5", size: 6 },
    },
    quiet: [
      { kind: "vocab", label: "背单词", meta: "打开生词复习" },
      { kind: "notes", label: "笔记回顾", meta: "今天最多 10 条" },
      { kind: "retest", label: "错题复测", meta: "复测到期考点" },
    ],
    mastery: { total: 144, lit: 0, mastered: 0, subjects },
    biqiLine: { text: "先做一小组。答完以后，我们再看哪里需要补一补。", source: "rule" },
  };
}

export function handleMockDeskRequest(
  method: string,
  params: Record<string, unknown> = {},
  local: Record<string, unknown> = {},
  nowMs = Date.now(),
): Record<string, unknown> {
  const clone = <T>(v: T): T => structuredClone(v);
  if (method.endsWith(".today")) {
    if (!local.mockToday) {
      local.mockToday = buildMockTodayData(new Date(nowMs));
    }
    return clone(local.mockToday as Record<string, unknown>);
  }
  if (method.endsWith(".set")) {
    const chapter = typeof params.chapter === "string" ? params.chapter : "";
    const size = typeof params.size === "number" && params.size > 0 ? params.size : 6;
    const candidates = STUDY_DESK_MOCK_DATA.questions.filter((q) => !chapter || q.k === chapter);
    const selected = [
      ...candidates,
      ...STUDY_DESK_MOCK_DATA.questions.filter((q) => !candidates.includes(q)),
    ].slice(0, size);
    const set = {
      setId: `demo-${nowMs}`,
      title: "C 语言 · 循环结构",
      questions: selected.map((q) => ({
        id: q.id,
        k: q.k,
        i: 0,
        kind: "single",
        q: q.q,
        o: q.o,
      })),
    };
    local.mockSet = set;
    return clone(set);
  }
  if (method.endsWith(".answer")) {
    const q = STUDY_DESK_MOCK_DATA.questions.find((item) => item.id === params.questionId);
    if (!q) {
      throw new Error("示意题目不存在");
    }
    const correct = params.answer === q.a;
    const confidence = typeof params.confidence === "number" ? params.confidence : 0;
    return {
      correct,
      answer: q.a,
      explanation: q.x,
      independent: correct && !params.hintUsed && confidence >= 70,
      item: { k: q.k, i: 0, state: "none" },
      lit: false,
      streakToday: 0,
    };
  }
  throw new Error("示意数据不支持这个操作");
}
