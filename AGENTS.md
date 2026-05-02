# AGENTS.md

## 项目概览

本仓库是 Chrome / Edge Manifest V3 扩展 `AI Subtitle and Web Translator`。它通过 OpenAI-compatible Chat Completions API 翻译 YouTube 字幕和普通网页正文，在 YouTube 播放器内显示双语字幕，并在网页段落下方插入译文。

## 运行入口

- `manifest.json` 是扩展配置源。
- YouTube 内容脚本：`src/content/youtube.ts` -> `content/youtube.js`。
- 网页翻译内容脚本：`src/content/pageTranslator.ts` -> `content/pageTranslator.js`。
- 后台 service worker：`src/background/index.ts` -> `background/index.js`。
- 弹窗：`src/popup/popup.ts` + `src/popup/popup.html` + `src/popup/popup.css`。
- 选项页：`src/options/options.ts` + `src/options/options.html` + `src/options/options.css`。
- 修改 TypeScript、HTML 或 CSS 后运行 `npm run build`，刷新根目录运行文件和 `dist/`。

## 开发注意事项

- 优先修改 `src/` 下源码和页面资源，不直接手改构建生成的 `content/`、`background/`、`options/`、`popup/`、`dist/`。
- 保持 Manifest V3 兼容。后台是 service worker，不依赖长期驻留内存状态。
- API Key、缓存和诊断数据保存在 `chrome.storage.local`；日志和导出内容不得泄露密钥、令牌、Authorization header 或完整敏感请求体。
- UI 文案保持中文，除非是在修改已有英文产品元数据。
- 除非需求明确并说明原因，不新增扩展权限。
- 网页翻译必须由弹窗手动触发，不在普通网页加载后自动翻译。
- 不移除 YouTube 原生字幕和 live caption 兜底路径。

## YouTube 字幕管线

核心文件：

- `src/content/youtube.ts`：加载流程、SPA 导航、翻译调度、弹窗消息、导出和诊断。
- `src/content/youtubeCaptionExtractor.ts`：字幕轨道发现与抓取。
- `src/content/youtubeTimedTextSniffer.ts`：监听页面实际发出的 timedtext / InnerTube 请求。
- `src/content/subtitleParser.ts`：本地解析、合并和句子边界切分。
- `src/content/subtitleScheduler.ts`、`src/content/subtitleLayer.ts`：播放器覆盖层渲染与时间同步。
- `src/background/translator.ts`：API 请求、提示词、响应解析和校验。

修改字幕时间轴、分段或覆盖率时，重点联动检查：

- `normalizeAndMergeCues`
- `normalizeLongCueTiming`
- `splitTextAtNaturalBoundaries`
- `translateCues`
- `refineSourceBatchTimeline`
- `buildRefinedSourceTimeline`
- `buildTranslatedTimeline`
- `buildProgressiveTimeline`
- `SubtitleScheduler.updateCues`

修改 YouTube 加载或重试时，重点检查：

- `loadForCurrentVideo`
- `observeYoutubeNavigation`
- `queueVideoReload`
- `waitForCaptionTracks`
- `installYoutubeTimedTextSniffer`
- `waitForSniffedTimedTextTracks`

行为约束：

- 先展示本地原文时间轴，再渐进替换为 AI 修正后的原文和译文。
- YouTube 字幕必须走 AI source refinement；不要因为本地分段看起来可读就跳过。
- `REFINE_SOURCE_CUES` 只能输出源语言文本，不能翻译；发现疑似目标语言输出时回退原文。
- 翻译以 AI-refined cue id 为准，尽量保持一条 refined cue 对应一条译文；无法可靠拆回同等数量完整句子时拒绝该批结果并回退。
- 只在完整句子边界切分，例如 `. ! ? 。！？`；不要因长度限制在逗号、分号、冒号、停顿或句中硬切。
- 英文切句要保护缩写、首字母和小数点。
- 清理标点空格，确保标点贴合正确的英文单词或 CJK 字符。
- 不为满足最小时长把 cue 延长到下一句开始之后；短字幕要足够可读，但不能长时间覆盖下一句。
- 暂停时字幕保持可见。
- 保持 `sourceIds`、`rawSourceIds` 与当前时间轴一致，覆盖本地合并/拆分、AI refinement、fallback、缓存和导出。
- YouTube SPA 切换、播放器更新、字幕轨道延迟出现和 sniffed timedtext 事件都应能触发加载；避免同一视频重复并发加载，但早期无轨道/无播放器结果不能永久阻断重试。

## 网页翻译

`src/content/pageTranslator.ts` 负责普通网页文本提取和译文插入：

- 排除脚本、样式、表单控件、SVG/canvas、隐藏元素和已有译文框。
- 按段落类块元素聚合文本，优先翻译当前可见内容，再处理屏幕外内容。
- 译文框插入到原文块下方；重新翻译或点击“清除译文”时移除旧译文框，不改写原始文本节点。

网页翻译请求使用 `TRANSLATE_WEB_PAGE_TEXTS`，由 service worker 携带 API Key 调用接口，并返回每个输入段落 id 对应的一条译文。

## API 与诊断

- API 目标是 OpenAI-compatible `/chat/completions`。
- 通过 API Base URL 和模型名兼容 DeepSeek、OpenAI、Kimi、Qwen、Zhipu、Volcengine 等提供方。
- 尽量要求模型返回严格 JSON，并保留 transient HTTP failure 的重试。
- `TRANSLATE_SUBTITLES` 必须校验 id 覆盖、顺序和一对一对齐。
- `GET_PAGE_STATUS` 提供弹窗状态。
- `EXPORT_SUBTITLES` 支持 `txt`、`srt`、`json`、`log`；`log` 导出运行诊断 JSON。
- 诊断应覆盖字幕发现、抓取失败、翻译批次、AI 时间轴校验、live mode、渲染时序和用户可见错误。

## 验证

文档改动无需构建。源码或页面资源改动后运行：

```sh
npm run typecheck
npm run build
node --check content/youtube.js
node --check content/pageTranslator.js
node --check background/index.js
node --check popup/popup.js
node --check options/options.js
```

关键手测场景：

1. YouTube 人工字幕、自动字幕、字幕轨道延迟出现、轨道不可用时 live-caption fallback。
2. YouTube SPA 视频切换无需刷新即可重新加载字幕。
3. AI-refined 原文保持源语言，译文和 refined cue 的时间范围、id 对齐。
4. 句子切分只发生在完整句末，不在逗号、小数点或常见缩写中间切。
5. 弹窗重试、清缓存、导出 TXT/SRT/JSON/log、原文显示和样式开关。
6. 普通文章页点击“翻译当前网页”，确认可见段落优先翻译；点击“清除译文”后不影响原文。
