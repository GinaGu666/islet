# 私人研究室 · VPS 部署与验收

沿用小岛单进程 Node 服务，默认关闭。先装服务端代码，再更新页面并刷新手机，最后启用。先检查本机目录、数据盘空间、Node 版本与现有 systemd 配置。不要覆盖现有环境文件，不要打印密钥或笔记，既有 Docker 与 Telegram 服务保持不动。

## 工作方式

- 只有配置的角色在聊天或原有自由时间可以选择 research_visit(start/status)。可传公开课题，返回值仅有排队结果、状态或配额。不会定时强制研究。聊天中开着工具即可发起，关闭自由时间仅停止定时发起。接单后即消耗当天一次额度，即使调用失败也不自动重跑。
- 每次研究用独立 OpenRouter 会话，固定 LAB_MODEL，不跟随临时聊天切换。只带角色名、公开问题与最近十个活跃课题的索引。无日记、普通记忆、聊天记录或个人资料。通过 research_read 续读，最新版本和历史版本都保留。Markdown 与公式按原文存储。每次最多 8 次模型请求、每轮 4096 输出 token、6 次工具调用、全程最多 3 次计算。这不是美元硬上限。费用计入现有服务端 OpenRouter 账户。
- 私有工具仅服务端研究会话可用。research_share 至多一次，可发 2000 字与一个已成功运行的 PNG。主线在空闲时按留言机制取回，读回存储成功后确认。已分享的快照进入聊天与备份。旧页面会截断长留言、丢掉图，先更新所有终端再启用。普通阅读记录不会收录独立会话结果。
- 岛主端没有私稿工具或浏览入口。服务沿用共享钥匙，持钥者能代发启动请求、查看已分享内容；这不是独立账号认证。VPS 管理员可读磁盘。模型处理的笔记、代码、文本输出会发往所选模型服务，论文检索词会交给相应检索站点。只放可供模型处理的科研材料。不要放隐私、密钥或受限数据。研究期间不合并角色；合并不会搬运研究室，变更角色 ID 时人工核对。
- 状态 ended 只表示会话结束，并不保证有新稿。重启后不会续跑中断任务，已写入的内容保留。若提示 started 但 busy 为 false，检查是否重启过。失败查状态，不记录请求或稿件。

## 1. 安装研究室与笔记

在干净的 feat/saturn-private-lab 分支（合并后可用 main）运行 node tools/test_lab.cjs，node tools/test_shelf_chat.cjs 和 node tools/test_free_reading.cjs。备份原部署与配置。按原部署方式将 server/ 同步到 /opt/islet/server/，包含 lab/，代码归 root，只读。不要使用删除同步，不要覆盖数据。确认服务只有一个实例、时区 Asia/Taipei。

从 /var/lib/islet-server/companions/ 的有效 snapshot.json 按角色名核对唯一目标，只输出匹配的目录 ID 和模型名，不读写笔记。确认手机该角色开启记忆同步。如果重名或模型不明，不猜。按实际环境修改 /etc/islet-server.env 中下列独立配置，不要把占位符直接照抄。保留原 OPENROUTER_KEY。

    LAB_CID=<目标角色的目录 ID>
    LAB_MODEL=<确认过的 OpenRouter 模型 ID>
    LAB_DAILY_LIMIT=1

LAB_CID 未设置即停用。LAB_SOCKET 暂时留空。systemctl restart islet-server 后检查 health，确认目标角色的工具清单有 research_visit，其他角色聊天无此工具。不要替用户触发付费研究。

启用每日本机备份（默认 DATA_DIR 为 /var/lib/islet-server，若自定义需一并修改 backup.service 的 Environment 和 ReadWritePaths）：

    cd /opt/islet/server/lab
    install -m 0644 islet-lab-backup.{service,timer} /etc/systemd/system/
    systemctl daemon-reload
    systemctl enable --now islet-lab-backup.timer
    systemctl start islet-lab-backup.service

研究室文件为 DATA_DIR/research/<cid> 下的 notes/、runs/、outbox.json 和 usage.json。备份保留最近14个日期，目录 DATA_DIR/lab-backups。另做加密异地备份可防磁盘故障。恢复时先停服务，将可信快照解至空目录，检查 JSON 与属主权限，保留现状副本再恢复选定版本。避免覆盖当天额度和投递状态。

## 2. 独立计算服务

需要 Python 3.11+（/usr/bin/python3）、Docker CLI、systemd cgroup v2 及独立的 rootless Docker。参照 [Docker 官方文档](https://docs.docker.com/engine/security/rootless/) 给独立普通账号 islet-lab（同名主组，有独立 home 和 subuid/subgid）安装用户态守护进程并开启 linger，验证 CPU、内存和 pids 控制器已委派。保留原守护进程。不能满足条件就只运行笔记，不降级为宿主 Python 或 rootful Docker。不要把 islet 或计算账号加入 docker 组。计算账号不得拥有小岛数据和环境文件访问权。

以 islet-lab 身份在其 rootless Docker 环境下确认 docker info，再构建：

    cd /opt/islet/server/lab
    docker build -t islet-python:1 .

以下由管理员在此目录执行，若已有同名服务或配置先核对：

    install -d -m 0755 -o root -g root /var/lib/islet-lab/datasets
    usermod -aG islet-lab islet
    printf 'DOCKER_HOST=unix:///run/user/%s/docker.sock\nDOCKER_CONFIG=/run/islet-lab/config\n' "$(id -u islet-lab)" > /etc/islet-lab.env
    chmod 600 /etc/islet-lab.env
    install -m 0644 islet-lab.service /etc/systemd/system/
    systemctl daemon-reload
    systemctl enable --now islet-lab.service
    systemctl restart islet-server
    cd /opt/islet
    sudo -u islet /usr/bin/python3 tools/test_lab_worker.py

单独部署 server/ 时从检出目录一并安装 tools/test_lab_worker.py 到该路径。测试约需40秒，包含超时、资源限制、无外网、文件隔离、权限、作图。再以计算账号确认 docker ps 没有残留 islet-job 容器。测试失败时保持 LAB_SOCKET 不配置。测试通过后才把以下一项加入 /etc/islet-server.env，再重启 islet-server。

    LAB_SOCKET=/run/islet-lab/jobs.sock

公开数据由管理员审核后放在上述 datasets 目录，root 持有、0644、普通文件、只读，名称用英数字、下划线或连字符，csv/tsv/json/txt 后缀，最多200个，每个不超过64 MiB。不要混入其他目录、链接或私人文件。每次最多挂载一个到 /data/input。容器离线，临时目录64 MiB，最多1 CPU、512 MiB、48进程、约30秒。工作区随任务删除，保留代码、镜像 ID、数据哈希、文本结果和一张 PNG。仅处理公开数据；Docker 仍共享宿主内核，高风险任务需要独立机器。镜像更新后重启 worker，再跑验收。用量与磁盘空间需监控。

## 3. 回退

先删 LAB_SOCKET 并重启 islet-server 即可停算保留笔记。删 LAB_CID 并重启即可关闭入口。停用 islet-lab.service 前等待在途任务结束，检查专用守护进程是否有残留任务。回退版本时保留 research 与 lab-backups 目录，不将其提交 Git。
