# ClawHunt #19997 — 微信小程序·重构迁移工程评测题包（B5 困难）

## 1. 概述
本仓库是一道完整的「微信小程序·重构迁移」工程评测题（Benchmark Package），模拟社区生鲜小程序从老版架构向具备并发竞态防护、精确分单位计价、跨页面状态同步架构的重构迁移过程。

### 目录结构
```text
TASK.md                     # 题面说明与全部业务契约（给被测者）
workspace/                  # 初始带真实病灶的微信小程序工程（直接跑 verifier 失败，reward=0）
  miniprogram/
    pages/orders/           # 订单列表（Tab 切换乱序、分页重叠、字面量 setData key 病灶）
    pages/checkout/         # 结算页（重复提交、失败 submitting 卡死病灶）
    services/               # orderApi（参数写死）、cartStore（未通知订阅者/角标）
    utils/cartCalc.js       # 金额计算（浮点元换算、门槛边界错误、未过滤未勾选商品）
solution/
  reference.patch           # 参考解：单调递增 seq 请求序号守卫（git apply 可干净应用）
  alternative.patch         # 第二正确实现：对象 token 纪元守卫 + commit 状态模型（同样 10/10 通过）
verifier/
  wx_simulator.js           # 纯 Node.js 零外部依赖小程序运行时沙箱（Page/App/setData 路径更新/wx.request 可控竞态）
  run_all.js                # 独立评测器（10 组功能、交互、竞态、跨页回归测试；支持 WORKSPACE_DIR 环境变量）
  mutants.js                # 18 个作弊/残缺变异体测试（全部被拒绝才退出码 0）
  verify_clean.py           # 一键干净副本复验脚本（生成 evidence/clean_verify.log）
Dockerfile                  # node:20-alpine 镜像定义
evidence/                   # clean_verify.log 与真实测试结果 PNG 图
LICENSE                     # MIT 许可证 + AI 模型训练与评测授权说明
```

## 2. 一键本地复验（零 npm 依赖）
要求本机有 `node`（Node 18/20+，实测 Node 24）与 `python`（含 git）：
```bash
# 1) 直接测初始带病灶 workspace（预期退出码 1，0/10 通过）
WORKSPACE_DIR=$PWD/workspace node verifier/run_all.js   # Windows PowerShell: $env:WORKSPACE_DIR="$PWD\workspace"; node verifier/run_all.js
node verifier/mutants.js   # 独立运行变异测试（未指定 REFERENCE_WORKSPACE 时自动构建参考解基准，18/18 拒绝）

# 2) 干净副本打补丁 + 双解验证 + 18 变异体全套验证并写入 evidence/clean_verify.log
python -X utf8 verifier/verify_clean.py
```
手动打补丁验证方式（标准 git 补丁，相对路径 `a/workspace/... b/workspace/...`）：
```bash
git init && git add workspace
git apply solution/reference.patch     # 或 solution/alternative.patch
WORKSPACE_DIR=$PWD/workspace node verifier/run_all.js
```

## 3. Docker 离线运行（`--network none`）
```bash
docker build -t clawhunt-19997-verify .
# 验证初始 workspace（预期失败退出码 1，reward=0）
docker run --rm --network none clawhunt-19997-verify node verifier/run_all.js
# 或在镜像内打参考补丁后验证（见 Dockerfile 内说明，可挂载补丁后 workspace）
```
注：本地实测与证据生成均基于本机 Node 运行时 + 干净临时 git 仓库副本完成（见 `evidence/clean_verify.log`），不依赖外网与第三方 npm 包。

## 4. 验收标准映射（对应订单 5 条标准）
1. **任务说明 + 初始 workspace + 参考解 + verifier 齐全**：`TASK.md`、`workspace/`、`solution/reference.patch` + `solution/alternative.patch`、`verifier/`。
2. **独立启动并稳定复现**：纯 Node.js 零外部依赖沙箱（`wx_simulator.js`），`Dockerfile`（`node:20-alpine`）支持 `--network none` 离线复现；`verify_clean.py` 在隔离 git 副本中实测 `git apply` 干净应用、退出码全符合预期。
3. **verifier 独立覆盖功能与回归（含交互/并发竞态）**：10 组测试覆盖金额边界与精度、优惠券门槛/封顶/空车、跨页 store 订阅与角标同步、订单接口参数透传、Tab 快速切换乱序响应/乱序失败竞态、分页并发防重与去重、`setData` 路径更新与下拉刷新生命周期、结算防连点与失败恢复。
4. **不完整实现/规避测试不通过；不同正确实现均通过**：初始病灶工程 0/10 失败；18 个变异体（含浮点回归、边界篡改、去掉请求序号守卫、字面量 setData、硬编码返回值、接口桩返回空等）100% 被拒绝；`reference.patch`（序号守卫）与 `alternative.patch`（对象 token 纪元 + commit 模型）两种不同架构实现均 10/10 通过。
5. **来源与授权说明**：全部代码自研原创，不含真实生产数据或凭证，采用 MIT License，并在 `LICENSE` 中明确附 AI 模型训练、加工与评测授权。

## 5. 证据文件
- `evidence/clean_verify.log`：初始 workspace 失败、reference/alternative 干净 git apply 后满分通过、18/18 变异体被拒绝的完整终端回执。
- `evidence/01_initial_vs_reference.png`、`evidence/02_alternative_and_mutants.png`：基于真实日志生成的结果图。
