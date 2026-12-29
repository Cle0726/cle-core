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

进度：核对了五个 PR，已建配套独立工作树。第一阶段在做顶栏、切换和原查看器内嵌。