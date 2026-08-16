# RESTART_CHECKLIST（重启验证清单，供重启后回合执行）

重启触发：本回合最后一步 POST /web-restart（dsh-web-restart 插件 respawn 同 argv 新进程）。
重启后必须逐项验证：

1. curl http://127.0.0.1:3080/obsidian-workbench/health → { ok:true, pid:<新pid> }
2. dev_plugin_status 中 [active] (@dsh-external/dsh-obsidian-workbench) 由 bundles 装配（entry 路径为 lib/index.js，非注入 registry）
3. curl /obsidian-workbench/state → fixture Vault 仍在（settings.yaml 持久化）
4. curl /obsidian-workbench/note?path=... 读取 fixture 笔记正常
5. curl /dsh-client-modules → 启动清单含 @dsh-external/dsh-obsidian-workbench 条目（client.js rev）
6. ~/.dsh/dsh-web.log 无 obsidian-workbench 相关错误
7. 原有功能回归：/web-restart、/vision-qwen-config 等既有插件端点存活（不破坏现有功能）
