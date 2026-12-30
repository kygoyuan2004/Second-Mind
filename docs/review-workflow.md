# 问 AI，再打开自己的笔记核对

[English instructions](#english) · 本指南对应开发分支。已发布的应用支持 AI 问答，新示例库、保存问答和摘录回顾仍在开发中。

> 让 AI 总结长文时，等第一个字特别慢。开投机解码有用吗？

这个问题需要把两件事分开看。模型读取长输入要花时间，之后还得逐步生成答案。看看模型引用了哪两篇笔记，哪句话支持了它的判断。

## 先跑一轮

**已连接模型**　在桌面版首次使用时选择「创建示例库并进入」。选择现有 Obsidian 库之外的普通目录。软件新建 `Second-Mind-Demo`、三份学习笔记和一个空的 `.obsidian` 目录。已有同名目录时会停止。选好可用模型，点推荐问题再点「问 AI」。也可以输入自己的问题。

**还没有模型**　示例库会展开「AI 问答实录节选」。这里重现一次 Pi 工作台在本机使用 Qwen3-4B-Instruct-2507 的回答。可以切换两轮、点引文、保存，或搜原文。自由提问需要模型。实录中的原句取自随应用提供的中文笔记，打开原文时会再到当前库核对。

**从源码试用**　在仓库根目录用 Node.js 22.22+（22.x）或 24.8+ 安装依赖。运行以下命令，然后用终端显示的本机地址、账号和临时密码登录。

```sh
npm ci
npm run demo:review
```

示例服务仅监听 `127.0.0.1`，默认关闭模型、联网搜索与向量服务。它使用临时示例库，无需配置自己的笔记。按 Ctrl+C 正常退出会清理临时目录。已下载的文件会保留。

## 找到影响速度的那一步

1. 点开第一条引文。[首字延迟.md](../desktop/review-notes/zh/首字延迟.md) 第 4 行写的是预填充。留意下一行，排队也可能延长等待。没有实际耗时记录时，无法确定本次请求慢在哪儿。
2. 点开第二条引文。[投机解码.md](../desktop/review-notes/zh/投机解码.md) 第 5 行说它主要加快后续生成，对读取输入的帮助有限。接着问「投机解码里，谁先猜，谁来验证？这能节省什么？」对照第 3、4 行，注意一次接受多个候选这个条件。
3. 换个问题试试。「[KV Cache](../desktop/review-notes/zh/KV%20Cache.md) 在每一步续写里究竟替我省了什么？请用一句话说明。」也可以问上次实测省了多少毫秒。这三篇笔记没有给实测值，不能从中推出具体数字。

AI 会出错。引文只说明文字能在笔记中找到。检查上下文、条件和时效性，再决定是否采纳结论。不同模型会检索不同片段，生成的回答和引用可能与实录不同。

## 留给下次复习

- **保存问答**　在带有可核对引文的模型回答下点「保存问答」。实录中点「保存这次问答实录」。先预览，再下载 Markdown。默认只保存当前一问，可选带上这个对话前面有引文的问答。每轮单独编号。文件包含提问、模型回答、所引笔记的相对路径、原句和当时的行号。未引用的命中、工具日志和附件文件不会单独附上。提问和回答本身仍可能涉及隐私。
- **做自己的卡片**　打开引文，选「摘录高亮原文」和「查看回顾」。记录自己的理解，例如「首字慢，先看预填充和排队。投机解码更可能加快后续输出」。下一步可以写「固定输出长度，对比长短输入的首字延迟」。
- **复核与带入**　导出前可选「复核原文」。原句移动后仍可唯一匹配时会更新行号。找不到、匹配不唯一或暂时无法读取时，会保留旧摘录并标注。下次打开「回顾」，点「从旧笔记带入待办」，选择一份 Markdown，挑选要继续的未完成事项。
- **精简版**　分享学习卡片前可切换到精简版。它省去自动附上的文件路径、行号和原文，仅根据标题、手写备注和下一步生成。请自行检查写入这些字段的内容，含引文的问答文件不会自动精简。

回顾只留在当前页面，刷新、离开或切换库之前先下载自用版。每次最多 30 条摘录，长行按界面所示截取。工作台可以复核不超过 2 MiB 的纯文本来源。带入时一次选一份不超过 2 MiB 的 UTF-8 Markdown，最多预览 30 项。相对路径中的特殊字符可能让回链以纯文本显示。

## 用自己的模板继续记录

读完一篇笔记，可以在「随心记」选择「读书摘记」。想把今天的进度留到晚上再补，就选「日记」。两边各有 6 个内置模板，切换知识库时会分别记住选择。

也可以[在浏览器里编辑提纲](https://kygoyuan2004.github.io/Second-Mind/templates/)。比如把「研究进度」改成两栏，下载为 `阅读进度.md`。在模板菜单点「从本地选择 .md」，或者把文件保存在知识库的 `模板/日记/` 里，点「刷新模板」。笔记模板放在 `模板/笔记/`。

```markdown
# {{date}} 日记

## 今天弄懂了什么

{{content}}

## 还想验证什么
```

- 点「自己写」会将输入放在 `{{content}}` 处。没有这个标记时，内容会放在第一个小标题下。日记里的 `{{date}}` 使用所选日期，笔记模板可用 `{{title}}` 表示标题。
- 上午记下「长文档的首字延迟可能来自预填充」。晚上再写「下次分别测排队和预填充时间」。如果今天已有日记，展开「查看原日记」，编辑新增段落，再点「确认追加」。不需要复制上午的内容。
- 预览期间原日记被其他设备修改时，点「保留本次编辑，载入最新日记」。确认新旧两段都正确，再保存。若在同一目录中找到两篇同日期文件，请先整理成一篇。

## 模型和文件

导出本身不触发生成，也不会改写原笔记。下载目录和剪贴板由你管理。在远程工作区查看、复核原文会访问所选的 Second Mind 服务。启用外部模型、联网搜索或远程向量服务之前，请先阅读[数据流说明](data-flow.md)。只使用你信任的服务。

<a id="english"></a>

## English

Ask why an AI takes so long to start summarizing a long document. Does speculative decoding help? The first two citations lead to line 4 of `首字延迟.md` and line 5 of `投机解码.md`. Check the neighboring lines. Input processing and queuing can both affect time to first token. Ask who proposes and who verifies candidate tokens, and when that saves steps.

Run `npm ci` and `npm run demo:review` from this development checkout. Use the printed loopback address and temporary credentials. The default session replays two recorded answers on three adapted Chinese study notes. Click the sources, move on to the follow-up, and preview the Markdown download. Press Ctrl+C to remove the temporary copy. For new questions, connect a model in the app.

**保存问答** saves the selected answer and its cited sources. Opt in to include earlier cited questions in this conversation. The file contains actual questions, answer text, relative paths, excerpts and line numbers at answer time. Check it before sharing. **回顾** lets you write your own study note, recheck its quotes and export a separate brief without automatic source details. Download your personal copy before closing or switching Vaults. The released apps support Q&A. These examples and export tools are in development.

### Continue a diary entry

[Customize a Markdown outline](https://kygoyuan2004.github.io/Second-Mind/templates/) and load the downloaded file in the template picker. When writing by hand, `{{content}}` marks where your text goes. Use `{{date}}` for the chosen date or `{{title}}` for a note title. On an existing day, expand the read-only original, edit only the addition and confirm. If another device has edited the diary, reload the current version, check your draft and confirm again.

## 这轮演示用的材料

[2 分 48 秒完整演示](assets/videos/full-tour.mp4)包含 9 个章节。搜笔记、直接提问、核对来源、摘录回顾、查看 AI 读过哪些材料、确认计划、写随心记和日记。02:06 开始整理视频，02:24 开始连接手机。电脑授权后，连接没有倒计时，用完请在任一端断开。

这次直接问 P99，再问怎样计算超时率，不需要在问题里要求引用。两轮回答分别带有 3 处和 2 处可点开的出处。每一次检索的结果可能不同。学习回顾这次请求了三个主题，AI 完整读了 6 份摘录，另外 44 份没有阅读。

[45 秒普通话问答版](assets/videos/review-zh.mp4)和[英文提问版](assets/videos/review-en.mp4)展示两轮问答。Qwen4-Max 在一个临时库中检索 50 篇技术笔记的摘录。先问 P99 能否推断指定门槛的超时率，再点开引用，追问怎样计算并导出。英文版使用独立的英文提问，原文和软件界面仍是中文。已剪短等待时间，中文片使用合成旁白。主片中的 37 次超时为算例。

- 在首页点「亲手核对片中的引用」，切换两处出处，再试算不同的超时次数。[中文实录](assets/videos/answers-zh.md)和[英文实录](assets/videos/answers-en.md)保留软件当时导出的完整两轮回答。行号属于临时库中的摘录。网页不调用模型。
- [20 秒短片](assets/videos/quick-look.mp4)由手机问答和桌面视频整理两次独立操作剪辑而成。[55 秒设备连接](assets/pairing/device-link.mp4)展示同一段对话中从低到中切换思考强度。使用的是手机尺寸浏览器。[在另一台设备上选择模型](device-link.md)。
- 另有[摘录](assets/videos/demo-citation.mp4)、[阅读范围](assets/videos/demo-review.mp4)、[学习计划](assets/videos/demo-draft-schedule.mp4)和[视频草稿](assets/videos/demo-video-notes.mp4)。主机保存前可以逐张放大草稿配图，本地预览版最多保留四张。视频时间戳学习与复习卡仍属独立原型。
- [56 秒手机工作台](assets/videos/device-writing.mp4)从授权开始，演示日记模板与追加、任务清单、上传录音、视频整理和电脑上的图片引文。手机用浏览器模拟，语音转写后手动校对，Qwen4-Max 处理示例视频与示例库问答。片中的 940 和 380 毫秒是课程模拟数据，不能用来评估软件性能。
- [44 秒实录](assets/videos/demo-writing.mp4)展示随心记的「读书摘记」和日记的「学习复盘」。打开最后保存的文件，可以看到晚上的新增内容接在早上的问题后面。
- 这些录屏来自本地开发版。浏览器体验、离线示例和桌面首次启动使用三篇随附的示例笔记，跟主片的 50 份摘录分开。模型配置和原始笔记没有随录屏分发。

## 官网演示与验收

首页、免安装体验、离线工具、示例库 ZIP 和免安装页的交互回放共用[示例文件](../desktop/review-notes/)。网页提供两轮中文实录的交互回放，英文页使用译文。点击编号可对照原文，选择「保存两轮问答 .md」会下载示例问答。网站不调用模型。手动选择的 UTF-8 Markdown 由当前页面读取，每批最多 30 个文件，每个不超过 2 MiB，合计不超过 8 MiB。重名笔记请分开处理。浏览器只知道文件名，行号取自打开文件时的快照。

```sh
npm run site:build
npm run site:check
npm run site:test
```

- 构建目录是 `dist/pages`。解压 `assets/second-mind-offline-zh.zip` 或 `assets/second-mind-offline-en.zip` 可取出单页工具。工具包不含用户导入的笔记。
- `site:test` 使用 Chrome 或 Playwright Chromium，可通过 `SECOND_MIND_TEST_CHROME` 指定。安装 Playwright 的 Firefox 和 WebKit 后，可用 `npm run site:test -- --all-engines` 追加跨引擎测试。

### 维护者录制随附三篇示例的操作

播放和构建官网直接读取成品。下面的命令仅录制三篇示例的本机问答，输出到 `dist/recordings/lesson/`，避免覆盖官网的千问主片。拍摄时，需要在相邻目录准备好同一开发分支的 Pi 源码和依赖，或使用 `--pi` 指定其根目录。准备 Chrome、FFmpeg（libx264 与 libass）、中英文字体，以及支持工具调用和流式响应的本机模型。录制命令在 Pi 临时示例库中实际发问，使用显卡或 CPU 的方式取决于你运行的模型服务。

在仓库外准备一份 JSON，例如 `{"port":8080,"model":"Qwen3-4B-Instruct-2507"}`。端口指向本机的 OpenAI 兼容 Chat Completions 服务。需要本机鉴权时可填写可选的 `token`。不要把配置、访问凭据或模型权重提交到仓库。

```sh
npm run demo:record -- --provider /path/to/local.json --pi ../Second-Mind-Pi
```

录制会检查两轮回答、四条原文和下载的内容。换模型或回答变化时会停止，先核对 `public/knowledge-lesson.js`、示例原句和字幕再更新视频。`npm run demo:cards` 生成中英文分享图。桌面图标由 `node scripts/render-desktop-icon.mjs` 单独生成。
