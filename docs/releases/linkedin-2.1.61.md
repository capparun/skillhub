# LinkedIn 2.1.61

2026-12-17 · soho-sourcing-v2.1.61

[正式包](../../public/download/soho-sourcing-v2.1.61.tar.gz) · [制品清单](../../public/download/soho-sourcing-v2.1.61.json)

730794 字节，334 个文件。SHA-256 为 `21013f399297a3ea4862ebb9ad5f5facc2a7fc09f8ebb00d7df54b17ead89683`。

## 更新

- 从经历详情识别现职，改进同公司多岗位、教育条目和明确空态的处理。
- 超时保留已核实内容并标记未完成栏目。Windows 确认中断任务时按需启动桥接，核对进程及会话状态后记录中断结果。
- 命令日志增加分段耗时。验收执行器在派发前写入未定回执，取得退出状态后再更新。
- 客户包排除开发测试文件。

## 验证

735 项离线回归通过。同一制品在 Mac 和 Windows 读取同一人，均取得 4 段经历，教育页明确为空。单次详细采集分别耗时 16.835 秒和 62.333 秒。Windows 原位升级、遗留任务恢复及搜索补测通过。搜索补测为一页三条，未据此推断批量速度。未包含原始个人资料。

## 复现

在仓库根目录执行，使用相同的 Python、gzip 和 Node 环境。

```sh
python3 scripts/build-linkedin-release.py --version 2.1.61 --server-url https://hunterskill.skills101.site --output-dir /tmp/soho-rebuild-2161
cmp /tmp/soho-rebuild-2161/soho-sourcing-v2.1.61.tar.gz public/download/soho-sourcing-v2.1.61.tar.gz
```
