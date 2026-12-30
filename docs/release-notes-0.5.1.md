# Second Mind v0.5.1 · Claude Agent SDK

适用平台为 Windows x64、Linux x64。请先更新保存知识库的主机，退出旧程序后再安装。手机重新扫码或打开新地址就能使用新版。

## 只记得几个词，也能找图

在电脑「搜原文」输入几个关键词，点「按线索找图」。配对设备搜过一次原文后也可以切换。列表会显示命中的文字和所在行，最多六张候选图。AI 可以分两步找图。先用相近的词查全库图片文字，再回到原笔记按行检查。Agent 查过却没有引用的配图可以另外打开。只命中部分词语的配图会单独标出，方便你自己核对。

主机会合并连续的保存操作。粘贴配图时优先检查变化的文件，已有相同内容就复用缓存。纯图形或看不清的文字仍然可能漏掉。

## 手机也能写，截图也能搜

- 在主机打开「连接设备」，核对两边的数字。默认只读搜索。仅对可信设备开启「我的设备 · 写作与媒体」。对方可以写日记、计划和随心记，选择模板，上传录音或口述。对方确认保存后会直接写入共享库。
- 勾选「允许使用 AI」可在配对设备选择模型和思考强度。两项权限都开启后，配合主机上可用的媒体组件和图片模型，支持视频上传、指定平台链接、关键帧预览与视频笔记。普通局域网页面不能直接录音时可选择录音文件。
- 工作台右上角新增「模板」入口。日记与笔记分别选择。已有当天日记时可核对原文再追加，遇到并发修改可重新载入原文并保留编辑。
- 主机离线识别笔记中嵌入的本地图片。可在「搜原文」查看进度、点开原图或关闭并清除识别缓存。相同内容复用本地识别缓存。OCR 可能漏字或误读公式，使用外部 AI 时相关文字可能随问题发送。
- Agent 可按笔记查找附近的配图，引用图中文字与所在行。电脑工作台会区分 AI 引文和本机找到的相关配图。要分析图形，可点开原图并选「加入提问」，发送时原图才会作为附件交给图片模型。
- 修复了回答刚结束时立即追问偶尔提示已有任务运行的问题。写作任务在草稿准备好后才通知完成。

[看 56 秒新版操作](https://kygoyuan2004.github.io/Second-Mind/#devices) · [了解权限与配对](https://github.com/kygoyuan2004/Second-Mind/blob/v0.5.1/docs/device-link.md)

## 下载与升级

- 请认准本系列的文件名前缀 `SecondMind-`，保留原知识库与应用数据目录。升级前请在应用菜单或托盘中退出旧版。
- Windows 选 `SecondMind-0.5.1-windows-x64-setup.exe`。安装程序未签名。Linux 选 AppImage 或 deb。
- 本页提供 `SHA256SUMS.txt`。连接远程工作区时，界面由远程服务提供，也需要更新服务端。

## English

Use 按线索找图 in the desktop search panel or paired search results to find an image by a few remembered words. The agent can search again with related terms and reopen the matching note before citing it. Local indexing now batches saves and reuses results for identical images.

Second Mind v0.5.1 for Claude Agent SDK adds opt-in writing and media on paired devices, a visible template switcher, and offline OCR for local note images with links back to the original. Search is the default. Only grant writing to a trusted device, as it can approve saves directly to the host Vault. AI is a separate permission. Video notes require both, working media tools and an image-capable model. The agent can inspect adjacent images using local OCR. Relevant text may go to your AI provider with your question. To analyze a diagram on the desktop, open it, choose **加入提问** and send the selected image to a vision model. Select the `SecondMind-` installer for your edition, quit the old app, update the host first, then pair again. See `SHA256SUMS.txt` for checksums.
