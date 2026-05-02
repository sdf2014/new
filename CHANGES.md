# 变更摘要

## 2026-05-01 YouTube 字幕提取增强

针对部分视频主动 InnerTube 请求返回 `LOGIN_REQUIRED: Sign in to confirm you’re not a bot`、网页端 timedtext URL 返回空字幕或 429 的情况，增强字幕轨道发现和排序。

本次继续补强“有时间戳但抓取为空”的路径：YouTube 返回 SRV3/YTT XML 时间轴、播放器 API 返回轨道对象或网页端 timedtext URL 不稳定时，也能尽量解析出可同步的播放器内字幕。

### 主要修改

- `src/content/youtubeTimedTextSniffer.ts`
  - 支持读取 `URL.href`、相对 `/api/timedtext` URL 和其它可字符串化请求对象。
  - fetch/XHR 拦截器记录最终 `response.url` / `responseURL`。
  - 从 InnerTube `/youtubei/v1/player` 响应中提取 `captionTracks`。
  - 从 `movie_player.getOption("captions", "tracklist")` 返回值里递归提取 timedtext/baseUrl，避免只触发不读取。
  - 移除 transcript panel 读取路径，不再打开 YouTube 右侧转录面板。

- `src/content/subtitleParser.ts`
  - `fetchCaptionTrack()` 新增 `srv3` 格式尝试。
  - XML 解析新增 SRV3/YTT `<p t="..." d="..."><s>...</s></p>` 时间轴支持，避免有时间戳但不是传统 `<text start dur>` 时被解析成 0 条。

- `src/content/youtubeCaptionExtractor.ts`
  - 合并 sniffed、page、script、InnerTube 等多来源轨道后统一排序，不再因先嗅探到任意 timedtext URL 就提前返回。
  - 页面注入快照读取 `INNERTUBE_CLIENT_NAME`、`INNERTUBE_CLIENT_VERSION`、`VISITOR_DATA`。
  - 增加 Android / iOS InnerTube player 兜底。
  - 轨道排序优先使用 `innertube` / `sniffed` 来源，以及带 `signature`、`expire`、`key`、`pot` 等完整参数的 URL。
  - 保留直接 timedtext 语言列表发现作为低优先级回退。

- `src/content/youtube.ts`
  - 加载时会关闭此前由旧版本误打开的转录面板，播放器字幕体验保持在覆盖层内。
  - 选中的第一条字幕轨道解析失败时，会继续尝试同语言和其它候选轨道，避免空的网页/嗅探 URL 遮蔽后续可用的 InnerTube URL。

- `src/shared/types.ts`
  - `YoutubeCaptionTrack.source` 增加 `"direct"`。

### 清理

删除 `src/` 根目录下不参与当前 Vite 构建的遗留文件，避免旧消息协议和旧入口误导维护：

- `captionCollector.ts`
- `contentScript.ts`
- `subtitleOverlay.ts`
- `subtitleTimeline.ts`
- `background.js`
- `content.js`
- `options.js`
- `popup.js`
- `content.css`
- `options.css`
- `popup.css`
- `options.html`
- `popup.html`

### 当前字幕提取顺序

```text
getYoutubeCaptionTracks(videoId):
  1. 读取嗅探器缓存
  2. 注入页面上下文快照
  3. 扫描页面脚本中的字幕数据
  4. 调用多个 InnerTube player client
  5. 尝试直接 timedtext 语言列表发现
  6. 再次读取嗅探器缓存
  7. 合并、去重、评分并排序所有候选轨道

loadForCurrentVideo(videoId):
  如果轨道发现或加载失败，保持短退避重试，不打开右侧转录面板
```

### 验证

已通过：

```sh
npm run typecheck
npm run build
node --check content/youtube.js
node --check content/pageTranslator.js
node --check background/index.js
node --check options/options.js
node --check popup/popup.js
```
