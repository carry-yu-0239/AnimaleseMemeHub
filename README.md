# AnimaleseMemeHub

**让每一个气泡，成为故事的一帧。**

[在线编辑器](https://carry-yu-0239.github.io/AnimaleseMemeHub/) · [MITNC-1.1](LICENSE)

AnimaleseMemeHub 是一款在浏览器中运行的 Animalese Meme 视频编辑器。把照片、台词、气泡、动效和配音编排成一段完整的视频，无需安装客户端或配置 API Key。

## 创作工具

- **多场景**：批量导入照片，拖动场景或台词排列故事。每个场景独立构图、滤镜、运镜，统一项目画幅；可设置留白、切换、复制与拆分。
- **画布**：单场景自动匹配导入照片原始画幅，支持完整显示、铺满裁切与手动缩放构图。
- **Y2K Digicam**：正面直闪、高光溢出、暗部数码噪声、白平衡偏移及可编辑的橙色日期戳。
- **像素字体**：Fusion Pixel 品牌字；App 默认使用完整融合像素字库，Web 选择后再异步载入。
- **气泡与字幕**：17 种气泡样式，自由拖拽、缩放、旋转、翻转，独立角色与多页台词，可沿用其他场景的角色音色和样式。
- **剧本**：按场景连续编排角色对白，支持批量录入、逐句试听、调整尾停与插入 0.1–20 秒静默片段。应用剧本可整体撤销。
- **双层时间轴**：场景与台词使用同一时间坐标，可跨场景拖动台词；拖动片段末端调整停留时间。时间刻度、播放定位、语音节奏与缩放一目了然。支持撤销、重做、循环播放与画面运镜。
- **直接编辑**：气泡拖动时自动吸附画布中线与其他气泡；桌面双击气泡编辑台词，方向键微调位置。
- **音效轨**：导入本地音频，自由调整起点、裁剪、音量和淡入淡出，支持重叠片段与真实混音导出。
- **自定义运镜**：分别设置场景起止构图与缓动曲线，气泡可固定或随画面移动。
- **辅助配音**：8 种性格、音高、语速及音量调节，本地音节合成。
- **导出**：PNG、WAV、MP4（设备支持 H.264/AAC 时）或 WebM，支持 JSON 项目备份、草稿恢复及撤销重做。
- **我的项目**：保存多个独立草稿，按最近编辑时间浏览封面，随时切换、复制、备份或恢复回收站项目。相同的图片和音频只存储一个内容副本。
- **素材库**：跨项目查找、预览、收藏图片与音频，替换照片、添加场景或加入音效轨。支持独立导入素材及安全清理未引用文件。
- **工作区备份**：从「我的项目」导出全部项目、回收站和收藏素材（128 MiB 以内），在其他设备合并导入，素材校验去重、保留已有项目。
- **多端界面**：桌面使用统一网格、独立滚动工具区与固定画布；手机竖屏突出画布和统一剪辑区域，横屏采用侧边工具栏、独立预览与播放控制、下方共享水平时间轴。支持独立浅色、石墨灰深色与跟随系统。时间轴刻度、片段边界和播放位置统一对应真实时间。

素材、草稿和作品均在浏览器本地处理，无需上传至服务端。旧的单图及多场景草稿自动迁移至本地项目库，原草稿保留为迁移备份。项目文件包含当前项目的全部场景及媒体。

## 致谢与项目定位

特别感谢小红书博主 **@olcchi** 及其作品 [ChoCho（woai.chocho.cc）](https://woai.chocho.cc/) 带来的创作灵感。

AnimaleseMemeHub 专注于 Animalese Meme 的视频编辑与后期编排。声音合成是基于 MIT 许可的 [animalese-js](https://github.com/moeru-ai/animalese-js) 二次开发实现的辅助功能。建议在本站进行视频剪辑；如需生成原始 Meme，欢迎移步 [@olcchi 的 ChoCho](https://woai.chocho.cc/)。

本项目独立维护，非 ChoCho 官方产品。第三方项目名称、品牌及素材的相关权利归各自权利人所有。请仅使用有权处理和发布的素材；如有权利或署名问题，可通过本仓库 Issues 联系维护者。

## 本地运行与构建

需要 Node.js 24+、pnpm 11、Python 3.12+、FFmpeg（无需 TTS 凭据）。

```bash
git clone https://github.com/carry-yu-0239/AnimaleseMemeHub.git
cd AnimaleseMemeHub
npm ci
git clone https://github.com/moeru-ai/animalese-js.git animalese-js
cd animalese-js
git checkout 3ccf98d85309b5f4453c2bf8922155e97d409e2d
pnpm install --frozen-lockfile --ignore-scripts
cd ..
python -m pip install 'fonttools[woff]==4.61.1' brotli==1.2.0
python scripts/prepare-fonts.py
node build.mjs
````

打开 `dist/index.html` 即可离线使用，或将整个 `dist/` 部署至静态服务器。离线使用融合像素字时，请将 `fonts/` 目录与 HTML 放在一起。也可通过环境变量 `ANIMALESE_ROOT` 使用同版本的已有引擎目录。GitHub Actions 从固定版本上游源码构建并部署 Pages。

## 许可

本项目原创部分使用 **[MIT + No Capture License 1.1（MITNC-1.1）](LICENSE)**，属于源码可用许可（source-available）。第三方部分包括 animalese-js、上游公开音节库及 fix-webm-duration，仍按各自原许可证分发；构建产物内嵌并附带完整许可清单 `LICENSES.txt`。MITNC 不覆盖第三方原始代码及素材。

字体由 [TakWolf / Fusion Pixel Font](https://github.com/TakWolf/fusion-pixel-font) 提供，版本 2026.11.10。完整字库和独立命名的品牌子集均保留上游 OFL 1.1 等许可与第三方声明，见构建产物 `fonts/` 及 `LICENSES.txt`。

许可原文来自 [the-shop/mitnc v1.1](https://github.com/the-shop/mitnc/tree/v1.1)。

## 原生客户端 · v0.5.5

基于 Tauri 2，Web、Windows、Android、macOS、iOS 共用编辑器源码。当前 GitHub Actions 发布 Windows x64 安装程序及 Android ARM64 测试 APK；macOS 和 iOS 的构建入口保留，暂未发布或验收。

本地草稿保存在应用私有数据目录，包含照片、所有气泡、台词、音色、动画和画幅。编辑时自动写入，最新完整快照原子替换，同时保存上一版可恢复副本。后台切换时立即尝试保存，桌面退出前等待写入完成。项目 JSON 可用于跨设备迁移；卸载或清除应用数据前建议导出备份。

原生客户端通过系统保存对话框导出图片、音轨、项目和视频。视频渲染继续使用共享 Canvas 与 Web Audio / MediaRecorder 管线，以实际 WebView 支持的编码格式为准。Android 试用 APK 使用系统要求的调试签名；Windows 安装包不使用正式证书。调试密钥可能随构建改变，升级前请备份项目。

### 构建客户端

完成前文 Web 构建，再执行对应平台的命令（Rust 和平台工具链见 [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/)）。

```sh
# Windows (Windows 主机)
npm run tauri -- build --bundles nsis

# Android (已安装 JDK、Android SDK/NDK)
npm run tauri -- android init
npm run tauri -- android build --debug --apk --target aarch64

# macOS / iOS (macOS 主机，尚未验收)
npm run tauri -- build --bundles dmg
npm run tauri -- ios init
npm run tauri -- ios build
```

草稿队列的并发与失败恢复测试：`npm test`；本地快照损坏恢复测试：`cargo test --manifest-path src-tauri/Cargo.toml --lib`。
