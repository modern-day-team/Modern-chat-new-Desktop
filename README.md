# Modern Chat 桌面版 · Modern Chat Desktop

版本：**V0.2.0**  
技术栈：Electron + Vue 3 + TypeScript + CSS + Rust（cdylib 内核 DLL）

---

## 一、快速开始

```bash
npm install
npm run build:native   # 编译 Rust DLL
npm run dev            # 同时启动 Vite 与 Electron 窗口
```

打包 Windows 安装包（同时生成规范命名的可执行包与 7z）：

```bash
npm run build:win
```

> 国内环境已通过 `.npmrc` 配置 Electron 镜像；若 Rust 依赖下载慢，本机 Cargo 已配置 rsproxy 镜像。

### 全自动打包器

`.github/workflows/build.yml` 会自动构建 6 个平台/架构组合：

| 系统 | x86_64 | arm64 |
| --- | --- | --- |
| Linux | AppImage | AppImage |
| Windows | NSIS 安装包 | NSIS 安装包 |
| macOS | DMG | DMG |

每个组合都会产出**直接可执行包**与**同名 `.7z`**（内含解压即用的程序目录），命名遵循：

```
Modern-chat-Desktop_{系统}_{架构}_{版本}
例如：Modern-chat-Desktop_Windows_x86_64_V0.2.0.exe / .7z
      Modern-chat-Desktop_Linux_arm64_V0.2.0.AppImage / .7z
      Modern-chat-Desktop_macOS_x86_64_V0.2.0.dmg / .7z
```

触发方式：推送 `V*` 标签，或在 GitHub Actions 中手动运行 `Build Modern Chat Desktop`（自动创建 Release 并附带全部 12 个产物）。本地单平台可用 `npm run build:win`，`scripts/package.mjs` 负责统一重命名与生成 7z。

**登录说明**：登录/注册/会话列表/消息获取/实时收发均接入线上服务端 `https://newchat.modern-chat.top/api/` 与 `/ws`。注册页会按 `/api/site` 动态显示邮箱与邮箱验证码字段。

---

## 二、架构

```
Electron 主进程（TS，仅做 IPC 编排）
├── koffi FFI
└── Rust 内核 DLL（native/target/release/）
    ├── core.dll           核心数据处理：URL 构建、响应归一、会话校验
    ├── network.dll        纯网络：REST（ureq）+ WebSocket（tungstenite，25s 心跳/自动重连）
    ├── file_storage.dll   纯文件存储：会话、设置、插件数据，含路径越界防护
    ├── setting.dll        用户设置：API 基址、超时、客户端标识头、偏好项
    └── plugins.dll        插件宿主：.modernchatplugin 解包、RPC 进程管理、权限校验
        └── plugin-host.exe  独立插件进程：加载单个插件 DLL，stdio JSON-RPC 与 plugins.dll 通信

Vue3 + TS + CSS 渲染层（src/renderer/）
├── 登录 / 注册（AuthView.vue）
├── 聊天页（ChatView.vue：图标栏、会话列表、消息区，实时 WS 收发）
├── 设置页（SettingsView.vue：外观/通知/布局/账号/两步验证/关于/插件管理）
└── 插件沙箱（PluginHost.vue：sandbox iframe，隔离变量与样式）
```

所有网络请求与本地文件存储均由 Rust DLL 承担，主进程不直接发请求、不直接读写核心数据文件。FFI 采用「调用方分配 1MB 缓冲区、Rust 写入 UTF-8 并返回字节数」，避免跨 DLL 内存释放。

---

## 三、安全设计

| 机制 | 实现 |
|---|---|
| 消息防注入 | 收到消息仅做纯文本渲染（Vue 文本插值，无 `v-html`） |
| 媒体域名白名单 | 仅 `https://` 且命中服务端 `/api/site` 的 `mediaDomains` 才解析为图片/视频/音频，否则显示原文本；服务端字段说明见 `服务端域名白名单接入说明.md` |
| 原生外壳移除 | `frame: false` + `Menu.setApplicationMenu(null)`，标题栏/窗口按钮自绘 |
| 敏感权限弹窗 | 插件声明敏感权限（会话/消息/网络/存储等）时弹窗征求同意，拒绝则不导入/不授权 |
| 核心数据隔离 | 插件沙箱拿不到 `window.modernChat`；渲染变量由插件 DLL 赋值、仅白名单放行，其余一律 `null` |
| 插件数据空间 | 每插件独立 `userData/plugins/<id>/data.json`，跨插件访问默认返回 `401`；仅 `allow_data_access` 显式声明放行 |
| 外部 URL 风险 | 插件自行解析外部 URL 需弹窗提醒，用户拒绝即阻止 |
| 插件包完整性 | `.modernchatplugin` / `.modcp` 先 deflate 压缩再 AES-256-GCM 加密，HKDF 按插件 ID 派生密钥，AAD 绑定文件头 |

---

## 四、插件系统

插件包格式：`MCPG` 魔数 + 版本 + 插件 ID + nonce + AEAD 密文（含 manifest、数据区、TOC）。支持 `.modernchatplugin`（全称）与 `.modcp`（简称），两者均可加载。

### 安装

设置 → 扩展 → 插件管理 → 导入插件包：
- **纯前端插件**（无 DLL）：提示「重载页面」按钮
- **带 DLL 插件**：提示「需要重启客户端插件{插件名称}才能生效」+ 重启按钮，重启后自动加载插件 DLL

### manifest.json 示例

```json
{
  "id": "hello-plugin",
  "name": "Hello Plugin",
  "version": "0.1.0",
  "description": "示例插件",
  "permissions": [],
  "entry": {
    "frontend": "index.js",
    "native": "lib/hello_plugin.dll",
    "style": "style.css"
  },
  "render": { "vars": ["title", "accentColor"] },
  "allow_data_access": []
}
```

前端插件导出 `mount(container, api)`；Rust 插件 DLL 导出 `mc_plugin_init`、`mc_plugin_invoke`、`mc_plugin_render_vars`（C-ABI）。

详细设计见 `插件.md`，示例包见 `examples/hello-plugin.modernchatplugin`、`examples/hello-plugin.modcp`。

---

## 五、独立插件打包器（`plugin-builder/`）

独立 Electron 应用，不耦合主程序：

```bash
cd plugin-builder
npm install
npm start          # 编译 builder.dll + 前端并启动打包器
# 或 npm run dev 开发模式
```

功能：
- 导入 JS / DLL / CSS 文件或整个插件目录一键打包
- 直接输入 Rust / Vue / CSS 源码，检测 `cargo` 与 `@vue/compiler-sfc` 环境后自动编译并打包
- 支持 Rust 目录（含 `Cargo.toml` + `src/lib.rs`）与 Vue 目录（含 `.vue` 入口）编译
- 输出 `.modernchatplugin` / `.modcp`，并可校验已有包

示例源码：`plugin-builder/examples/{hello-plugin,pure-frontend,rs-dir-demo,vue-dir-demo}`。

---

## 六、目录说明

```
src/main/                 Electron 主进程与 FFI 编排
src/preload/              contextBridge 暴露 API
src/renderer/             Vue 渲染层（登录/聊天/设置/插件沙箱）
native/                   Rust workspace（5 个核心 DLL + 插件格式/宿主/CLI）
plugin-builder/           独立图形化插件打包器
examples/                 示例插件包
后端/modern-chat-new/      服务端源码（参考）
插件.md                   插件包方案设计
服务端域名白名单接入说明.md  服务端 mediaDomains 字段改动说明
```
