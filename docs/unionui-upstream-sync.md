# UnionUI 上游同步说明

本 fork 的产品品牌是 `UnionUI`。上游代码仍保留若干 `aionui` 内部标识（例如存储目录、协议 scheme、IPC 事件和工作区包名），这些标识用于兼容已有用户数据和本地 WebUI，不应在同步时机械替换。

## UNIONUI CUSTOMIZATION 标记

以下位置包含带 `UNIONUI CUSTOMIZATION` 注释的行为改动：

- `packages/desktop/src/renderer/utils/discontinuedBuild.ts`
- `packages/desktop/electron.vite.config.ts`
- `packages/desktop/src/renderer/components/settings/UpdateMigrationDialog.tsx`
- `packages/desktop/src/renderer/components/settings/SettingsModal/contents/AboutModalContent.tsx`
- `packages/desktop/src/renderer/components/layout/Titlebar/index.tsx`
- `packages/desktop/src/renderer/index.html`
- `packages/desktop/src/renderer/components/layout/Layout.tsx`
- `packages/desktop/src/renderer/components/settings/useUpdateNotificationController.ts`
- `packages/desktop/src/renderer/components/layout/InstallationIntegrityDialog.tsx`
- `packages/desktop/src/common/api/ClientFactory.ts`
- `packages/desktop/electron-builder.yml`
- `package.json`
- `public/manifest.webmanifest`

这些改动的目的只有两个：让 UnionUI 不进入上游官网迁移/账号引导链路，以及把用户可见品牌改成 UnionUI。更新上游后优先检查这些标记和 `IS_DISCONTINUED_BUILD` 的来源。

## 登录与官网迁移研究

上游新增的“登录/官网”体验不是本地 WebUI 的认证要求，而是发布构建的产品迁移流程：

- 上游 `packages/desktop/src/renderer/utils/discontinuedBuild.ts` 明确说明，最终的 discontinued build 会把 `IS_DISCONTINUED_BUILD` 设为 `true`，并进入引导官网的分支；普通构建保持 `false`。
- UnionUI 在 `packages/desktop/electron.vite.config.ts` 中把主进程和 renderer 两个编译标志固定为 `false`，因此桌面端不会进入该官网迁移流程。
- 本地 WebUI 的 `/login`、`/logout`、`/api/auth/user`、JWT 和 WebSocket 会话仍由 AionCore 提供；这是远程浏览器访问本地 WebUI 的原有认证，不属于本次移除范围。

因此本 fork 的实际边界是：**桌面应用取消上游官网账号/迁移引导；本地 WebUI 认证保持不变。**

## 可选远程认证中继

`remote-relay/` 是独立 Docker 镜像源码，放在现有 WebUI 前面提供额外的单密码门禁。它只管理自己的 `unionui_relay_session` Cookie，并把上游 WebUI 的其他 Cookie、HTTP 流和 WebSocket 继续转发；它不会替换本地 WebUI 账号，也不会修改 AionCore。

中继密码默认随机生成，也可以通过 `UNIONUI_RELAY_PASSWORD` 手动设置。失败请求有递增延迟，连续 5 次失败会临时锁定；公网部署仍应配合 HTTPS、反向代理和防火墙。

## 不要回滚的兼容边界

- 不删除本地 WebUI 的 `/login`、`/logout`、`/api/auth/user`、JWT 或 WebSocket 会话。
- 不修改 AionCore 仓库；该目录可能有用户自己的脏改动。
- 不改 `aionui` 存储键、数据目录、协议 scheme、App ID 和内部包名，避免已有数据和深链失效。
- 不把 Apache-2.0 许可证和上游版权/归属头替换成 UnionUI 独占声明。
- `packages/desktop/src/process/services/updateFeed.ts` 和 `packages/desktop/src/process/bridge/updateBridge.ts` 仍保留上游 CDN / release-note 默认值；这不是账号登录链路，但在发布独立的 UnionUI 更新服务前必须单独切换或关闭。

## 品牌替换范围

桌面可见标题、通知、登录页文案、About 页面、PWA 元数据、恢复/更新入口、模型归因标识和打包产品名已改为 `UnionUI`。语言包中的品牌替换是机械文本变更，不涉及 key 结构；运行 `bun run i18n:types` 和 `node scripts/check-i18n.js` 进行校验。仓库目标地址为 `AngleNaris/UnionUI`；完成 GitHub 重命名后这些链接即可生效。

## 许可证结论

仓库使用 Apache License 2.0。允许修改、制作衍生作品和再分发，但分发时必须附带许可证、保留版权/归属信息，并在修改文件中留下显著修改说明；许可证第 6 节也明确不授予上游商标或产品名的使用权。因此本 fork 使用 `UnionUI` 作为独立品牌，并保留必要的来源说明。

核对来源：

- 上游许可证文件：<https://github.com/iOfficeAI/AionUi/blob/main/LICENSE>
- 上游 discontinued-build 说明：<https://github.com/iOfficeAI/AionUi/blob/main/packages/desktop/src/renderer/utils/discontinuedBuild.ts>
- Apache License 2.0 正文：<https://www.apache.org/licenses/LICENSE-2.0>
