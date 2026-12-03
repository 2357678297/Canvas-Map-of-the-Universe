# 浪浪创意工作台 · Windows

适用于 Windows 10/11 x64。桌面版包含 Vue 工作台和仅在本机回环地址运行的服务。可按功能选平台模型、自带 Key 或本机模型服务。项目默认保存在本机，可按项目开启云同步。

Windows 安装包、源码 ZIP 和 SHA-256 校验值见 [GitHub Releases](https://github.com/2357678297/Canvas-Map-of-the-Universe/releases)。

### 从源码构建

需要 Windows x64、Node.js 24、npm。先在源码根目录运行：

```powershell
npm --prefix app ci
npm --prefix app/desktop ci
npm --prefix app/desktop run test:desktop
npm --prefix app/desktop run prepare:desktop
```

在一个终端运行 `npm --prefix app/desktop run dev:usage`，再在另一个终端运行 `npm --prefix app/desktop start`。开发版使用本机启用服务，数据存放在 `%LOCALAPPDATA%\WalangxStudioDev`。用 `npm --prefix app/desktop run pack:win` 可生成开发安装包；包位于 `app/desktop/out`。开发包和正式包应分别构建和标记。

### 正式发行构建

在构建终端设置 `WALANGX_DESKTOP_RELEASE=1` 和 `WALANGX_DESKTOP_TERMS_EFFECTIVE_DATE`（`YYYY-MM-DD`），然后运行 `npm --prefix app/desktop run pack:win`。条款版本默认为 `1.0`，可通过 `WALANGX_DESKTOP_TERMS_VERSION` 更改。正式版需要可用的 HTTPS 启用服务，默认 `https://walangx.cn/api/desktop-studio/usage`，可通过 `WALANGX_DESKTOP_USAGE_ENDPOINT` 更改。签名材料通过 electron-builder 的发行环境配置。正式版数据存放在 `%LOCALAPPDATA%\WalangxStudio`。

首次启用需要用户同意条款并联网；启用后可离线打开工作台和本机项目。使用模型时，所选服务商会接收完成该任务所需的数据。平台登录和云同步通过线上服务。此源码包包含运行桌面应用所需的本机后端、协议和同步客户端，不含线上服务的生产配置或数据。

DEEIX Chat 代码改编自 [d4724833447e36f073b833d36acf783f44c60fb3](https://github.com/DEEIX-AI/DEEIX-Chat/tree/d4724833447e36f073b833d36acf783f44c60fb3)。上游 [LICENSE](app/desktop/licenses/DEEIX-Chat/LICENSE) 和 [NOTICE](app/desktop/licenses/DEEIX-Chat/NOTICE) 随源码与安装包保留。
