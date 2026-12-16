# K6-19d：rich 文本 extras（mermaid + KaTeX）纯函数与控制器对照表

基线：`gh/main@754f9cd4` 时代。对照对象：super-pinkie `ui/injections/laolao-rich.js`（563 行）。
范围来自本线交付的 `K6-next-refresh.md` 深核：main 的 `components/markdown.ts`（1654 行，markdown-it + DOMPurify + highlight.js）已覆盖基础 Markdown/代码高亮/表格；图表由在途 #151 负责；**本单只补 mermaid + KaTeX 数学**。

| 注入里实际做的事                                                                                   | 纯函数                                                    | cle-core 原状态                 | 本单落点                                           |
| -------------------------------------------------------------------------------------------------- | --------------------------------------------------------- | ------------------------------- | -------------------------------------------------- |
| mermaid 配色：day/night 调色板 + `cScale0..11` 展开                                                | `mermaidThemeVariables` / `RICH_PALETTE`                  | 完全没有（main mermaid 0 命中） | `rich-math.ts`                                     |
| `mermaid.initialize({securityLevel:'strict', theme:'base', themeVariables, flowchart, mindmap})`   | `mermaidInitOptions`                                      | 完全没有                        | 同上                                               |
| 宽图判定：超过气泡 1.25 倍则按可读尺寸、上限 2.2 倍、可横向滑动                                    | `mermaidFit` / `MERMAID_WIDE_RATIO` / `MERMAID_MAX_SCALE` | 完全没有                        | 同上                                               |
| 数学节点 display/inline 判定（`pk-math--block`/`--display`）                                       | `isDisplayMath`                                           | 完全没有                        | 同上                                               |
| KaTeX 渲染参数（`throwOnError:false`, `strict:'ignore'`, `trust:false`, `output:'htmlAndMathml'`） | `katexOptions`                                            | 完全没有                        | 同上                                               |
| 按需加载一次、主题变化才 initialize、**先 parse 校验再 render**、并发时跳过                        | 运行时状态机                                              | 完全没有                        | `rich-math-controller.ts`（注入 renderer，无 DOM） |
| 单个公式失败不影响其它公式（注入版 `is-error`）                                                    | 运行时                                                    | 完全没有                        | 控制器逐节点 try/catch                             |
| 实际 DOM 挂载、MutationObserver、`window.__laolaoRich`、`pk-rich` 源码折叠按钮                     | 无（DOM 副作用）                                          | —                               | **不迁**：无新全局/新观察器；宿主组件后续接入      |

## 约束

- 无 `window.__*` / `window.Pinkie.*` 新名字；通过 `pinkie-engines.ts` 的 `rich-math` 引擎项暴露。
- 无 DOM/MutationObserver/CSS；渲染器由宿主注入（测试用 stub）。
- 视觉影响为零：本单不接线到消息渲染，等宿主单独接并跑视觉基线。

## 验证

- `rich-math.test.ts` 8 个 + `rich-math-controller.test.ts` 7 个，先红后绿。
- `pinkie-engines.test.ts` 跟随引擎清单（`>=13` 断言，不写死数字）。

> **2026-12-14 静态补记**：上表「不迁」指 [#154 · `7a00579a`](https://github.com/Cle0726/cle-core/commit/7a00579a55eb1e1ccfbb1d4227057a26621a59bc) 当时的范围。产品 `17fe08c0` 的旧注入已有 [`window.__laolaoRich`](https://github.com/Cle0726/super-pinkie/blob/17fe08c00d49b388a9d144aaf3c8fec5febaac88/ui/injections/laolao-rich.js#L15-L16) 和 [`window.__laolaoRichApi`](https://github.com/Cle0726/super-pinkie/blob/17fe08c00d49b388a9d144aaf3c8fec5febaac88/ui/injections/laolao-rich.js#L562)。[#608 · `d21df2f8`](https://github.com/Cle0726/cle-core/commit/d21df2f83bbc26732655701494ddadf3ecae1813) 随 [#730 · `8e9452d9`](https://github.com/Cle0726/cle-core/commit/8e9452d92276b0d6ca84f46947b6edbd9bb8d3de) 合入时保留了这两个名字，并非新增；[#583 · `fc38454c`](https://github.com/Cle0726/cle-core/commit/fc38454c28f7f860cbe152efa06ccda9bb4859e1) 将入口移到 [`590-rich.ts`](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/boot/590-rich.ts#L1-L6)。
>
> 内核 `5f2814a2` 的[入口判断](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/lib/rich-math/rich-boot.ts#L109-L115)只在 `__laolaoRich` 的值转成布尔值为真时提前返回，不看属性是否存在，也不检查[另一个名字 `__laolaoRichApi`](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/lib/rich-math/rich-boot.ts#L490)。例如标记为 `false` 而另一项有值时，不会在此处提前返回。
>
> 只核对两仓固定源码和合成真值，未运行界面或验证加载顺序，不能据此判断实际由哪一侧接管，也不能据此删除旧注入。
