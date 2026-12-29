# Lab GPU Monitor · 实验室 GPU 监控平台 · v1.0.1

![实验室 GPU 监控平台主机总览和 GPU 详情](docs/images/gpu-dashboard.png)

在本机浏览器查看多台 NVIDIA GPU 主机的网络连通性、显存占用及 GPU 利用率，自动推荐较空闲的设备。适合需要频繁选择实验服务器的科研人员。

## 界面预览

一览各主机的 GPU 利用率、已用显存、空闲设备推荐及单机详情。

*界面使用文档示例 IP 与模拟 GPU 状态，适合在公开文档中演示。*

## 工作流程

```mermaid
flowchart LR
    A["本机浏览器<br/>添加主机"] --> B["本地 Node.js 服务"]
    B --> C["Ping 连通性检测"]
    B --> D["OpenSSH 登录"]
    D --> E["远程 nvidia-smi"]
    C --> F["状态与显存总览"]
    E --> F
    F --> G["按利用率和空闲显存推荐 GPU"]
```

- 支持一键并发检测多台服务器，查看每张 GPU 的详细数据。
- 最近 5 分钟内的可用结果参与推荐，优先利用率不超过 10% 且空闲显存较多的设备。
- 沿用系统 OpenSSH 配置，Windows 提供交互式公钥配置。
- 服务仅监听本机回环地址，主机列表和设置存放在当前浏览器。

## 快速开始

确保本机可以访问目标服务器，已安装 Node.js 及 OpenSSH 客户端，目标主机可通过 SSH 执行 `nvidia-smi`。

```powershell
node server.mjs
```

打开 <http://127.0.0.1:8765/>，输入自己的服务器 IP。设置用户名、端口或已配置的 SSH 别名后即可检测。Windows 上可双击 `start.cmd` 启动，也可选择使用 `start-hidden.vbs` 和 Node 可执行文件路径做本地后台启动。

## 配置 SSH

已有免密登录时可直接检测。在页面「设置」中填写对应 SSH 用户名或别名。需要安装公钥时，Windows 用户可点击「启用免密」，在出现的终端中核对主机指纹并根据提示输入密码。程序会识别远端 Windows OpenSSH，按其默认账户权限配置公钥，并验证免密登录。已有自定义密钥路径时，在自己系统的 OpenSSH 配置中维护 `IdentityFile`。

可将 `ssh-aliases.example.json` 复制成 `ssh-aliases.json`，填写自己管理的 IP 与 SSH 别名映射。启动时会校验别名与主机地址是否相符。本地配置已在 Git 中忽略。

可通过环境变量 `LAB_GPU_PORT` 修改监听端口，`LAB_GPU_SSH_USER` 设置默认 SSH 用户名。Ping 无响应时，SSH 查询仍会独立进行。

## 目录结构

| 文件 | 职责 |
| --- | --- |
| `index.html` | 总览界面、主机管理、GPU 推荐 |
| `server.mjs` | 本地 API、Ping、SSH 与 GPU 查询 |
| `setup-ssh.ps1` | Windows SSH 公钥配置 |
| `start.cmd`、`start-hidden.vbs` | Windows 启动入口 |
| `ssh-aliases.example.json` | 空配置模板 |

## 许可证

[PolyForm Noncommercial License 1.0.0](LICENSE)。

## Agent CLI

在项目根目录使用 Node.js 22.13+。默认连接本机 8765，LAB_GPU_PORT 可覆盖。status 查询后端，hosts 显示已配置别名。check 对已授权的实验室主机执行现有只读监测，不会配置 SSH。

```text
node agent-cli.cjs --help
node agent-cli.cjs status
```

可用命令为 `status | hosts | check IPv4 [ALIAS]`。成功输出 JSON，帮助输出文本。退出码 0 表示成功，1 表示运行失败，2 表示参数错误。
