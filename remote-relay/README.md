# UnionUI Remote Relay

这是一个可选的、独立部署的远程认证中继。它放在 UnionUI WebUI 前面，提供一层“单密码”门禁，然后把 HTTP、流式请求和 WebSocket 转发到现有 WebUI。

它不会修改 AionCore，也不会替换 WebUI 原本的 `/login`、用户名、密码和会话机制。首次访问时先通过中继密码，随后仍按现有 WebUI 规则登录。

## Docker

在运行 UnionUI WebUI 的主机上：

```bash
docker build -t unionui-relay ./remote-relay
docker run --rm \
  --name unionui-relay \
  -p 8080:8080 \
  -e UNIONUI_UPSTREAM=http://host.docker.internal:25808 \
  unionui-relay
```

不设置 `UNIONUI_RELAY_PASSWORD` 时，容器启动日志会生成一串随机密码并只打印一次。手动设置密码：

```bash
docker run --rm \
  --name unionui-relay \
  -p 8080:8080 \
  -e UNIONUI_UPSTREAM=http://host.docker.internal:25808 \
  -e UNIONUI_RELAY_PASSWORD='change-this-to-a-long-random-value' \
  unionui-relay
```

Docker Desktop 支持 `host.docker.internal`。Linux 主机可以改用：

```bash
-e UNIONUI_UPSTREAM=http://172.17.0.1:25808
```

或者让中继使用 host network，并把上游写成 `http://127.0.0.1:25808`。

## 配置

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `UNIONUI_UPSTREAM` | `http://host.docker.internal:25808` | 现有 UnionUI WebUI 地址 |
| `UNIONUI_RELAY_PASSWORD` | 自动生成 | 中继密码，至少 8 个字符 |
| `UNIONUI_RELAY_PORT` | `8080` | 中继监听端口 |
| `UNIONUI_RELAY_HOST` | `0.0.0.0` | 监听地址 |
| `UNIONUI_RELAY_COOKIE_SECURE` | `false` | 已由 HTTPS 反向代理终止 TLS 时可设为 `true` |
| `UNIONUI_RELAY_SESSION_TTL_MS` | 7 天 | 中继会话有效期 |

健康检查地址：`/__unionui_health`。

## 防爆破边界

- 密码使用 SHA-256 摘要比较，不在日志中打印手动密码。
- 同一来源连续失败会逐步延迟；5 次失败后短时锁定。
- 中继会话使用 HttpOnly、SameSite=Lax Cookie，默认内存存储，重启后全部失效。
- 这是便利性中继，不是完整的互联网身份系统。公开部署时仍建议使用 HTTPS、反向代理和防火墙，并限制暴露端口。
