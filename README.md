# AnimaleseMemeHub

**让每一个气泡，成为故事的一帧。**

[在线编辑器](https://carry-yu-0239.github.io/AnimaleseMemeHub/) · [MITNC-1.1](LICENSE)

AnimaleseMemeHub 是一款在浏览器中运行的 Animalese Meme 视频编辑器。把照片、台词、气泡、动效和配音编排成一段完整的视频，无需安装客户端或配置 API Key。

## 创作工具

- **画布**：本地照片、手机拍照入口、五种画幅、色调及构图调节。
- **气泡与字幕**：17 种气泡样式，自由拖拽、缩放、旋转、翻转，独立角色与多页台词。
- **时间轴**：排序、预览、入场动画、逐字显示、停留时长、循环播放与画面运镜。
- **辅助配音**：8 种性格、音高、语速及音量调节，本地音节合成。
- **导出**：PNG、WAV、MP4（设备支持 H.264/AAC 时）或 WebM，支持 JSON 项目备份、草稿恢复及撤销重做。
- **多端界面**：桌面工作台、手机底部工具栏与可收起编辑面板，适配横屏。

素材、草稿和作品均在浏览器本地处理，无需上传至服务端。

## 致谢与项目定位

特别感谢小红书博主 **@olcchi** 及其作品 [ChoCho（woai.chocho.cc）](https://woai.chocho.cc/) 带来的创作灵感。

AnimaleseMemeHub 专注于 Animalese Meme 的视频编辑与后期编排。声音合成是基于 MIT 许可的 [animalese-js](https://github.com/moeru-ai/animalese-js) 二次开发实现的辅助功能。建议在本站进行视频剪辑；如需生成原始 Meme，欢迎移步 [@olcchi 的 ChoCho](https://woai.chocho.cc/)。

本项目独立维护，非 ChoCho 官方产品。第三方项目名称、品牌及素材的相关权利归各自权利人所有。请仅使用有权处理和发布的素材；如有权利或署名问题，可通过本仓库 Issues 联系维护者。

## 本地运行与构建

需要 Node.js 24+、pnpm 11 和 FFmpeg（无需 TTS 凭据）。

```bash
git clone https://github.com/carry-yu-0239/AnimaleseMemeHub.git
cd AnimaleseMemeHub
git clone https://github.com/moeru-ai/animalese-js.git animalese-js
cd animalese-js
git checkout 3ccf98d85309b5f4453c2bf8922155e97d409e2d
pnpm install --frozen-lockfile --ignore-scripts
cd ..
node build.mjs
````

打开 `dist/index.html` 即可离线使用，或将 `dist/` 部署至静态服务器。也可通过环境变量 `ANIMALESE_ROOT` 使用同版本的已有引擎目录。GitHub Actions 从固定版本上游源码构建并部署 Pages。

## 许可

本项目原创部分使用 **[MIT + No Capture License 1.1（MITNC-1.1）](LICENSE)**，属于源码可用许可（source-available）。第三方部分包括 animalese-js、上游公开音节库及 fix-webm-duration，仍按各自原许可证分发；构建产物内嵌并附带完整许可清单 `LICENSES.txt`。MITNC 不覆盖第三方原始代码及素材。

许可原文来自 [the-shop/mitnc v1.1](https://github.com/the-shop/mitnc/tree/v1.1)。
