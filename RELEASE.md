# AnimaleseMemeHub 0.2.0

把创作工作台带到桌面与手机，离线使用同一套编辑器。

- Tauri 2 客户端，共用原有 Web 界面、动画和声音引擎。
- 草稿保存至应用私有目录，包含照片与台词，原子更新并保留上一版恢复副本。
- 后台切换及时保存，Windows 正常关闭前等待落盘。
- 通过系统文件对话框导出 PNG、WAV、JSON 和设备支持的 MP4 / WebM。
- 网页继续使用 IndexedDB；JSON 项目文件支持网页与客户端之间迁移。

## 下载

- `windows-x64-setup.exe`：Windows x64 安装程序，未使用正式签名证书。
- `android-arm64-debug.apk`：Android 7.0+ ARM64 测试 APK，使用 Android 必需的调试签名，未使用正式发布证书。若下次构建签名不同，需要先备份项目并卸载旧版本。
- `offline.zip`：解压后用浏览器打开 index.html。
- `SHA256SUMS.txt`：下载文件校验值。

此版本为预发行，尚未进行真实 Windows/Android 设备上的全流程验收。视频编码支持取决于系统 WebView，macOS/iOS 构建入口已保留但暂未发布。
