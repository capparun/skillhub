# LinkedIn 正式发布清单

1. 对照上一正式包、待发布包、两端验收结果及 Skill 命令参考，逐项复核用户能做什么、怎样确认范围、哪些结果可能不完整、如何续接。更新 src/app/skills/linkedin/landing.tsx 与 manual/page.tsx、示例和必要的 commands.json。两页都显示目标版本。即使功能未变，也要在发布记录注明复核结论。
2. 执行 python3 website-linkedin/build.py。在桌面和手机宽度检查介绍、手册、复制示例和安装入口。备份旧页面，先部署静态资产，再切换两页。安装页仍以正式通道为准。
3. 在实际发布环境使用最新发布脚本及同版 scripts/lib，管理后台也必须部署含此检查的版本。运行 node scripts/publish-linkedin-release.mjs --version "$VERSION" --artifact-dir "$STAGE" --acceptance-file "$STAGE/acceptance.json" --check-only。两页任一不可用、主标题版本不符或关键入口缺失均停止。检查只验证页面结构，不能替代步骤 1 的内容复核。
4. 完成原有授权与发布流程，正式写入前自动重查。若中断且通道未切换，恢复原页面并核对。成功后从公网重新检查两页、安装页、latest 与下载 SHA-256，归档版本、时间及证据。不要把测试包发布当作正式发布。

## 正式发布必做的源码归档

- 发布前从上一份独立 LinkedIn 标签建立 codex/linkedin-VERSION-release。只选本产品文件，逐项审查差异及包内容，排除账号、候选人、日志、凭据、本机路径、备份和其他产品。禁止全目录暂存。
- 在 public/download 放同一验收包及 stable 清单，在 docs/releases/linkedin-VERSION.md 记录 SHA-256、范围、异常、回退依据。验收操作事故与业务干预分别统计。运行 python3 scripts/verify-linkedin-archive.py "$VERSION" --ref "$COMMIT"。重建不一致即停止。
- 公网复核通过后，在该提交创建附注标签 soho-sourcing-vVERSION，注明哈希。原子推送独立分支及标签，禁止覆盖已有标签。执行 python3 scripts/verify-linkedin-archive.py "$VERSION" --remote，保留输出。失败时标记归档未完成，不重复切换线上版本。

## LinkedIn 开发与 CI

从 codex/linkedin-dev 开发，保留 soho-sourcing-v2.1.87 为祖先。产品源码在 distribution/linkedin-only，镜像由 scripts/sync-linkedin-skills.mjs 生成。在独立工作树操作，不从共享项目当前 HEAD 发布。
开发分支推送会重验 2.1.87 基线及当前发布规则和页面。正式发布前先推送 codex/linkedin-VERSION-release 分支，等待 LinkedIn archive 成功，再切换官网。公网复核后按上文原子推送同一提交的分支与附注标签，等待标签的远端核验成功后才能报告归档完成。新版本须继承本工作流。不得移动历史标签。
