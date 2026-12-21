# 同一条消息，三种验证方法

## 给同事的 30 秒解释

患者预约成功，后台写完通知就宕机了。重启后，同一条消息又来了。患者会看到几条通知？

- **属性测试**像反复演练。让工具组合不同的重试方式，实际跑代码。一旦出错，它还会尝试删掉无关步骤，留下一个容易复现的例子。
- **TLA+** 像在白板上推演所有允许的先后顺序。我们写清谁能做什么、哪里会宕机，让工具在这个模型里寻找会丢消息或重复通知的路径。
- **Lean 4** 像请一位严格的数学审稿人检查推理。只要每次按同一规则记账，同一个事件 ID 来任意多次，账本里也只会有一条。

三者可以共享同一条业务规则。系统必须允许重复投递，同时让每个事件只产生一份可见记录。

## 五分钟演示

在仓库根目录运行。首次构建需要下载 Docker 镜像，Lean 使用 Linux AMD64 镜像。

```sh
pnpm install --frozen-lockfile
pnpm infra
pnpm test:property
pnpm model:check delivery
pnpm proof:check
```

### 1. 先问大家哪里可能丢消息

把 ACK 理解成告诉队列“这条已经处理完了，可以删了”。先让大家猜下面两条路径的结果。

| 执行顺序 | 结果 |
|---|---|
| 收到 A → ACK → 写入前崩溃 | 队列已经删除 A，数据库里也没有 A |
| 收到 A → 写入 → ACK 前崩溃 → 重投 A | 队列再送一次。PostgreSQL 按同一个事件 ID 写入，原记录保持不变 |

### 2. 用 fast-check 找一个容易复现的失败

[属性测试](../../test/delivery.property.test.ts) 先通过真实 HTTP 接口预约再取消。Outbox 发布两个不同的事件 A 和 B。它们属于同一个预约，因此按预约 ID 去重会误删其中一个。

每轮用独立内存队列模型，投递 A、B 和最多 6 个额外副本。fast-check 生成最多 12 个处理动作。写入前中断用 `before`，写入后丢失 ACK 用 `after`，正常完成用 `ack`。动作耗尽后健康处理剩下的副本。每一步都检查真实 PostgreSQL 中的 ID，结束时再检查两条记录都在、队列已空。

正常流程使用 50 次检查，包含固定故障示例。测试里的错误对照会提前 ACK。观察输出中的缩减结果。

```json
{"copies":[],"attempts":["before"]}
```

不需要额外副本，只需一次写入前中断就能让错误实现丢掉 A。这里保留队首模拟重投，另一个[系统测试](../../test/system.test.ts)会真正让 worker 子进程退出。可用 `pnpm test:system` 单独运行。

正常属性失败时，复制 fast-check 报告的 seed 和 path，分别设置 `FC_SEED` 和 `FC_PATH`，重新运行 `pnpm test:property`。更换 seed 探索新样本前清除 path。

### 3. 用 TLC 找出导致同一问题的先后顺序

打开 [Delivery.tla](../../formal/delivery/Delivery.tla)。在输出里找到 `earlyAck` 的 `NoLostEvent` 反例。关注 `EarlyAck → WorkerCrash`，这对应刚才的 `before`。再看 `noInbox` 的 `Project → WorkerCrash → Restart → Receive → Project`，第二次写入会产生重复效果。

TLC 在当前模型中遍历 1,138 个可达状态。它把 Outbox 和 Inbox 写入抽象为原子动作，限制为两个事件、一个 Relay、一次 Relay 故障、一个 worker。worker 可以反复崩溃。沿着 `Back to state` 读一圈，会发现即使去重正确，持续崩溃也能让队列一直排不空。

### 4. 用 Lean 证明任意长度的重投序列

打开 [CareFlow.lean](../../formal/lean/CareFlow.lean)。把已经成功执行存储动作的事件 ID 排成一列，例如 A、B、A、A。在空表上逐个执行 `deliver`，遇到已有 ID 就保留原表。

- `inbox_unique` 通过归纳证明，任意有限长度的输入都不会留下重复 ID。
- `inbox_members` 证明最终表中的 ID 恰好就是输入中出现过的 ID。这条也很重要，永远返回空表同样没有重复，却把所有消息都丢了。

最后问大家一句：如果 worker 在写入前就 ACK 并宕机，Lean 的这两条证明还成立吗？**成立。** A 没有进入存储动作的输入序列。要回答“已提交的 A 最后会不会进入这个序列”，还需要交付协议模型和真实故障测试。

完整验证范围见[场景清单](../engineering/testing.md)。这里的通知和时间线保存在同一个文档里，外部短信服务还需要独立的幂等和对账设计。
