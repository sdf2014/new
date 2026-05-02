# AI Subtitle and Web Translator

一个 Chrome / Edge Manifest V3 扩展，通过 OpenAI-compatible Chat Completions API 翻译 YouTube 字幕和普通网页正文。

## 功能

- 在 YouTube 播放器内显示双语字幕覆盖层。
- 支持人工字幕、自动字幕、页面字幕轨道、InnerTube 轨道和 live caption 兜底。
- 对字幕进行本地合并、AI 源文修正、逐批翻译和渐进显示。
- 普通网页可从弹窗手动触发全文翻译，并在原段落下方插入译文框。
- 通过 background service worker 调用 API，API Key 和缓存保存在本地 `chrome.storage.local`。
- 支持弹窗重试、清缓存、清除网页译文、导出字幕和导出诊断日志。
- 提供选项页配置 API、语言、字幕显示和样式。

## 项目结构

```text
.
├── manifest.json
├── package.json
├── src/
│   ├── background/
│   ├── content/
│   ├── options/
│   ├── popup/
│   └── shared/
├── icons/
├── content/      # 构建生成，供 manifest 加载
├── background/   # 构建生成，供 manifest 加载
├── options/      # 构建生成，供 manifest 加载
├── popup/        # 构建生成，供 manifest 加载
└── dist/         # 可加载的完整扩展目录
```

## 安装和构建

```sh
npm install
npm run build
```

`npm run build` 会先执行 typecheck，再重新生成根目录运行文件和 `dist/`。

## 加载扩展

1. 打开 Chrome 或 Edge。
2. 进入 `chrome://extensions` 或 `edge://extensions`。
3. 开启“开发者模式”。
4. 点击“加载已解压的扩展程序”。
5. 选择本项目生成的 `dist/` 文件夹。

## 配置

在扩展选项页配置：

- `API Base URL`，例如 `https://api.openai.com/v1`
- `API Key`
- `model`
- 源语言和目标语言
- 原文/译文显示、上下顺序、字号、底部位置、背景透明度和最大宽度

接口需兼容 OpenAI `/chat/completions`。

## 使用

- YouTube：打开带字幕的视频后，扩展会尝试自动加载字幕并渐进翻译。
- 普通网页：打开弹窗，点击“翻译当前网页”；需要移除译文时点击“清除译文”。
- 排障：在弹窗中使用重试、导出字幕或导出日志。

## 开发

```sh
npm run typecheck
npm run build
node --check content/youtube.js
node --check content/pageTranslator.js
node --check background/index.js
node --check popup/popup.js
node --check options/options.js
```

开发时优先修改 `src/` 下源码和页面资源，再运行构建。更多维护注意事项见 `AGENTS.md`。
