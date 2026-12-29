# 聊天页标签 · 12 月 29 日

基线 cle-core 56489440f。顶栏由 app-topbar.ts:62 的 dashboard-header 画，mode-switcher-boot.ts:219 写 data-laolao-mode-label，skin-theme.css:645 用 ::after 显示。classic-shell-boot.ts:127 另管分栏面包屑。产品旧注入 laolao-mode-switcher.js 也写同一属性。仅在聊天页有标签时让原面包屑隐藏，保留右侧 actions、用量和子会话入口。

建议先并 #1762（点选已在基线，artifact-viewer.ts:502、635 和 artifacts.css:955 勿重复套用），再 #1798（997-metre-header-rail.css:7–20 按目录、1100 断点与 --metre-board-w 让位）、#1796（chat-pane.ts:350、1141、1291、1430 和 scroll.ts:89 负责进出子会话）、#1802（chat-pane.ts:745、chat-send.ts:1473、session-titles.ts 清理摘录），最后本分支。产品先 #1363 再配套草稿，artifacts.mjs:16–38、183–209 和 read 分支要保留交付筛选、乱码检测和同文件版本归并。产品旧弹窗断言见 artifacts-viewer-open-order-real、artifacts-preview-current-real。

| 基线格式 | 现在能看及方式 | 缺口 |
|---|---|---|
| HTML、MD、PDF、docx、pptx、xlsx、csv、tsv | 沙箱、output-preview | 复用版本和点选 |
| doc、ppt、xls、wps、et、dps、rtf、odt、odp、ods、EPUB、OFD | 打不开 | 本地转换、文本或包内页 |
| png、jpg、gif、webp、bmp、svg、avif | 浏览器图片 | 缩放 |
| ico、heic、tiff、psd | 打不开 | 解码或合成图 |
| mp4、webm、mov、mp3、wav、m4a | 浏览器依编码播放 | 调速、字幕 |
| mkv、avi、flac、ogg、aac、srt、vtt | 打不开 | 容器、字幕 |
| TXT、常见源码、JSON、XML、YAML、SQL | 明确交付后看文本 | 高亮、分段、日志、ipynb、diff |
| Mermaid、流程图、思维导图、zip、7z、rar、tar.gz | 打不开 | 图、受限目录及单项 |
| STL、OBJ、GLB、DWG、AI、Sketch、XMind | 打不开 | 旋转、内嵌图或目录 |
| 字体、eml、msg、ics、vcf、未知及可执行文件 | 打不开 | 安全摘要、只读信息和兜底 |

进度：内核草稿 #1804。已按 `FINAL.md`（12-29 定稿）完成第一阶段实现与真产品全皮肤出图，撤掉旧 REVIEW-1..4 遗留的左右并排（删除 `chat-tab-layout.ts`）、自定义全屏（`data-work-full` / `.pinkie-tab-expand`）、内嵌工具栏行（`.pinkie-art-view__head`）与多余 `›` 分隔符；会话标签 100% 保留碧琪/壁纸/气泡/输入框/右侧工具条，作品标签直接铺满 `main.content` 全区，顶栏右端切换为「打开」「点选修改」「⋯」（版本/下载/位置/重命名/来源会话/移除均收入 `⋯`），顶部重复模式名已去掉。

### 第一阶段视觉验收与逐像素核对（2026-12-29，真产品全皮肤：`cpe` 新编 Control UI + `wt-shots` 完整产品注入与皮肤，基线 `pkg-main` = `origin/main` `3420127d3` 同皮肤）

- 单张原尺寸 PNG：`F:\Projects\pinkie-wt\cpe\.artifacts\tab-shots\final\`（日/夜 1440×900 会话页、网页、PDF、长文档、图片、切回会话页、⋯ 菜单，及日/夜 390×900 窄屏横滑与作品铺满）
- 拼图：`F:\Projects\pinkie-wt\cpe\briefs\chat-tabs-1229\final.jpg`
- 逐像素比对（1440×900，减少动效 + 冻结时间/随机 + 动画停止，顶栏底边 `y = 44`，侧栏右边 `x = 238`，顶栏以下共 `1,232,640` 像素）：
  - 日间初始会话页 vs `main`：顶栏以下差异 **5 / 1,232,640 像素（0.000406%，最大通道差 1**，位于 `1160..1188, 843..844` 毛玻璃/圆角抗锯齿 1-LSB；此前不含会话列表更新的同场景 run 为 **0 / 1,232,640**）；侧栏 `5 / 214,200`；打开 4 个作品再切回会话页 vs 初始会话页：**0 / 1,232,640 像素**。
  - 夜间初始会话页 vs `main`：顶栏以下差异 **12 / 1,232,640 像素（0.000974%，最大通道差 7**，位于 `9..221, 872..890` 侧栏左下圆角毛玻璃抗锯齿边）；打开 4 个作品再切回会话页 vs `main`：**16 / 1,232,640 像素（0.001298%）**；切回会话页 vs 初始夜间会话页：**4 / 1,232,640 像素**（`719..720, 105..107` 气泡圆角抗锯齿）。
  - 几何对齐：`day/night 1440` 顶栏 `238..1440 × 0..44`、侧栏 `0..238 × 0..900`、内容区及作品全页 `238..1440 × 44..900`（`iframe` 与 `main.content` 0px 误差，无内嵌工具栏行）；`390×900` 标签条可横滑（`scrollWidth 691 > clientWidth 184`），作品铺满 `0..390 × 58..900`。
- 自动化验证：9 个单元测试文件共 102 条全过（含 `chat-open-tabs.test.ts` 7 条）；`artifact-pick.mjs`（1440/820 × 日/夜）全皮肤端到端通过；所有改动文件 `tsgo` 零类型错误。待协调者与用户确认图后进入第二阶段（常见文件格式）。