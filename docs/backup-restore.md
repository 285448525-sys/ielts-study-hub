# KV 备份与恢复操作手册（DATA-01 / OBS-01）

> 适用：ielts-study-hub 的 Cloudflare KV（Pages 绑定名 `SYNC_KV`）。
> 脚本：`scripts/backup-kv.mjs`（备份）、`scripts/check-health.mjs`（健康探针）。
> 🔴 备份文件包含**用户账号、密码盐与哈希、同步数据、订单/VIP/邀请码**，
> 属于最高敏感级别：只留在本机或加密介质，**任何情况下不得提交进 Git、不得贴群、不得当附件发**。

---

## 0. 前置条件

| 项 | 从哪拿 | 用途 |
|---|---|---|
| 账号 ID | Cloudflare 控制台右侧 / Workers & Pages 概览 | REST API 路径 `/accounts/<id>/...` |
| API Token | My Profile → API Tokens → Create Token | 备份要 **KV:Read**；恢复才要 **KV:Edit** |
| KV namespace ID | 控制台 → Workers & Pages → KV → 命名空间详情 | `--namespace` 或 `CLOUDFLARE_KV_NAMESPACE_ID` |

Token 建议按最小权限创建：权限选 `Account → Workers KV Storage → Read`（备份专用），
Resources 限定到本账号、必要时限定到单个 namespace。恢复用的 Edit Token 平时不要导出到
长期环境变量里，用完即删/轮换。

环境变量只放当前 shell 或密码管理器：

```bash
export CLOUDFLARE_ACCOUNT_ID=你的32位账号ID
export CLOUDFLARE_API_TOKEN=你的只读Token
export CLOUDFLARE_KV_NAMESPACE_ID=你的namespaceID
```

> 不要把 token 写进 `.env` 后 `git add`，也不要写进脚本源码；脚本只从环境变量读。
> CI 里用仓库 Secrets（GitHub Actions）或平台的加密变量。

---

## 1. 备份执行

### 1.1 标准全量

```bash
node scripts/backup-kv.mjs
```

默认导出 8 个前缀：`user: sync: meta: vip: order: inv: inv2e: invst:`。
前缀匹配是字符串前缀，因此 `user:` 会自动包含 `user:e:`，`sync:` 包含 `sync:e:`，
`meta:` 包含 `meta:e:`。

### 1.2 指定前缀 / 输出目录 / 并发

```bash
# 只备份账号与同步数据
node scripts/backup-kv.mjs --prefix user: --prefix sync: --prefix meta:

# 逗号写法等价
node scripts/backup-kv.mjs --prefix vip:,order:,inv:

# 输出到外置加密盘（目录不存在会自动创建）
node scripts/backup-kv.mjs --out /Volumes/KV-BACKUP/ielts

# 免费版读配额紧张时降低并发
node scripts/backup-kv.mjs --concurrency 2
```

### 1.3 输出物

```
<out>/kv-backup-2026-12-15T03-12-45Z.jsonl
```

- 文件名带 **UTC** 日期时间（同一秒重复执行会因 `wx` 独占写而报错，等一秒重跑即可）。
- 每行一个键，格式：

```json
{"key":"user:e:a@b.com","prefix":"user:","value":"{\"email\":\"a@b.com\",\"salt\":\"...\",\"hash\":\"...\"}","metadata":{},"expiration":1735689600}
```

- `value` 是 KV 原始字符串（同步数据就是整份 JSON 文本），恢复时原样写回。
- 仅当 KV 键带 metadata / expiration 时才出现对应字段；恢复时要一并带上，否则 TTL 会被清掉。
- 文件权限固定为 `0600`，仍建议目录本身也在加密卷上。

### 1.4 退出码与失败处理

- `0`：全部成功。
- `1`：配置错误，或**有键没导出**。失败键名与原因只打印在本机 stderr，重跑一次通常能补齐
  （网络抖动、单键读失败）；连续失败要查配额与 token 权限。
- `130`：Ctrl-C 中断。已写入的行仍然有效，但这是**不完整备份**，不要当成完整快照使用。

脚本不打印 token、不打印请求头；Cloudflare 错误只保留 HTTP 状态与错误码。

### 1.5 成本提醒（免费版）

备份 N 个键大约消耗：`N` 次 **读** + `ceil(N/1000)` 次 **list**。
免费额度是每日 10 万读、1,000 list、1,000 写、1,000 删除，先算再跑。

---

## 2. 备份保存

1. **绝不入 Git**：仓库 `.gitignore` 已加入 `/backups/` 与 `*.jsonl`。每次备份后仍要
   `git status` 复核；`docs/*` 与 `scripts/*` 默认整目录忽略，仅放行本文件与
   `scripts/backup-kv.mjs`、`scripts/check-health.mjs` 两支维护脚本（便于复现），
   其余文件不会入库；`_redirects` 已阻断 `/docs/*`、`/scripts/*` 的外部访问，防止随 Pages 静态发布。
2. 目录建议：`~/kv-backups/2026/12/`，文件名自带 UTC 时间戳，按名排序即时间顺序。
3. 至少两份异地：本机加密盘 + 私有云盘/对象存储（关闭公开访问、开启版本与 MFA）。
   上传前可压成加密包（如 `age`/`gpg`），密码与备份分开保管。
4. 不要通过聊天工具、邮件附件、公开网盘分享链接传输。
5. 备份完成立刻核对：行数、文件大小、抽查 2–3 个键能在 JSONL 里搜到。

---

## 3. 恢复操作

### 3.1 恢复前必须做的三件事

1. **停写**：选低峰维护窗口，公告暂停云同步；如能操作控制台，可先把 `SYNC_KV` 绑定临时
   指向测试 namespace，避免用户继续写入生产。至少要做到「恢复期间不要有批量写入」。
2. **先备份现状**：对当前生产再跑一次 `node scripts/backup-kv.mjs --out backups/pre-restore`。
   没有现状备份就不许恢复——KV 没有版本历史，覆盖/删除不可撤销。
3. **确定目标快照**：按文件名 UTC 时间选**最新且完整**的一份；确认该次退出码为 0。

### 3.2 冲突规则

- **以最新备份为准**：同一键在多个备份里出现时，取时间戳最新的那份；不跨备份合并字段。
- 恢复前先备份的「现状」只用于回滚，不与旧备份混合回灌。
- 手工改过的键（`vip:`、`order:`）先对照备份里的 `updated`/`ts` 与后台记录；
  支付相关键以订单号、交易流水为准，必要时人工确认后再写。
- `sync:` 与 `meta:` 成对恢复：`meta:` 是同步数据的摘要（ts/bytes/hash），只恢复 `sync:`
  会让客户端拿旧 meta 误判「没变化」。若 meta 缺失，接口会按 sync 原文自愈，但不要主动留脏。
- `inv2e:` 是「邀请码 → 账号」唯一映射，恢复后抽查确保一个码只对应一个账号。
- 恢复采用「同名覆盖」：没有条件写/CAS，后写者胜。所以必须先停写，否则用户新数据会被旧备份盖掉。

### 3.3 单键回灌（REST API）

适合只坏了一两个键。下面的例子从 JSONL 取一行，按原 key/value 写回：

```bash
# 从备份里取一行（示例：找某个账号）
LINE=$(grep -m1 '"key":"user:e:a@b.com"' backups/kv-backup-2026-12-15T03-12-45Z.jsonl)

KEY=$(printf '%s' "$LINE" | python3 -c 'import json,sys; print(json.load(sys.stdin)["key"])')
ENC=$(python3 -c 'import urllib.parse,sys; print(urllib.parse.quote(sys.argv[1], safe=""))' "$KEY")

printf '%s' "$LINE" \
  | python3 -c 'import json,sys; sys.stdout.write(json.load(sys.stdin)["value"])' \
  | curl -sS -X PUT \
      "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/storage/kv/namespaces/$CLOUDFLARE_KV_NAMESPACE_ID/values/$ENC" \
      -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
      --data-binary @-
```

- 需要 **KV:Edit** token；备份用的只读 token 会 403。
- key 必须整体 URL 编码（`:`、`/`、`@` 等），上面 `urllib.parse.quote(..., safe="")` 已处理。
- 响应应为 `{"success":true,...}`；不放心就再 `GET .../values/<ENC>` 读回比对。

若键带 `expiration`（绝对 Unix 秒），要在 PUT 的 JSON body 里带上；直接用 `--data-binary`
发原始 value 会丢掉 TTL。这类键优先用下面的 bulk 方式（保留字段）或 wrangler + 控制台补 TTL。

### 3.4 批量回灌（REST bulk，推荐整份恢复）

先把 JSONL 切分（bulk 单次上限 **10,000 键 / 100 MB，先到先限**），再转成数组。
只恢复 `user:`/`vip:`/`order:`/`inv:` 等小值时可按 10,000 行切；**含 `sync:`/`meta:`
时值可能有 MB 级**，必须按体积切，否则一批轻松超 100 MB。保守做法：含同步数据时
每批 50 行，并 `ls -lh` 检查单批不超过 80 MB。

```bash
mkdir -p /tmp/kv-restore

# 小值键用 10000；备份里含 sync:/meta: 时改成 50
CHUNK_LINES=10000
split -l "$CHUNK_LINES" backups/kv-backup-2026-12-15T03-12-45Z.jsonl /tmp/kv-restore/chunk-
ls -lh /tmp/kv-restore/   # 单批超过 ~80 MB 就把 CHUNK_LINES 再调小重切

for f in /tmp/kv-restore/chunk-*; do
  jq -s '[.[] | {key, value}
          + (if .metadata then {metadata} else {} end)
          + (if .expiration then {expiration} else {} end)]' "$f" > "$f.json"
  curl -sS -X PUT \
    "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/storage/kv/namespaces/$CLOUDFLARE_KV_NAMESPACE_ID/bulk" \
    -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
    -H 'Content-Type: application/json' \
    --data-binary "@$f.json"
  echo
  sleep 1   # 别打满免费版写配额
done
```

- 每批 curl 后检查响应里的 `success:true`，并留意 `result` 中是否有逐键失败项；
  失败键单独按 3.3/3.5 重试，不要整批反复覆盖。
- 恢复顺序建议：`user:`（账号能登录）→ `vip:` / `order:` → `inv:` / `inv2e:` / `invst:`
  → `sync:` / `meta:`（成对）→ 其余。按前缀拆文件时用 `grep`/`jq` 分组后再各跑一次 bulk。
- bulk 里的 `expiration` 是绝对时间；备份里的过期时间若已过去，写回后会立即过期，属正常。
- 免费版 **1,000 写/日**：超出会 429/报配额错误。全量恢复上千键要分多日或临时升级；
  每批之间留间隔，不要并发猛打。
- 没有 `jq` 的机器可先 `brew install jq`，或按 3.5 逐键用 wrangler。

### 3.5 单键回灌（wrangler，免 curl）

```bash
# 值较短：直接把 value 作为参数（注意引号）
npx wrangler kv key put --namespace-id "$CLOUDFLARE_KV_NAMESPACE_ID" --remote \
  "user:e:a@b.com" '{"email":"a@b.com","salt":"...","hash":"..."}'

# 值较长（同步数据动辄 MB）：先写到临时文件，再用 --path
python3 - <<'PY'
import json
line = open('backups/kv-backup-2026-12-15T03-12-45Z.jsonl', encoding='utf-8').readline()
open('/tmp/kv-value.txt', 'w', encoding='utf-8').write(json.loads(line)['value'])
PY
npx wrangler kv key put --namespace-id "$CLOUDFLARE_KV_NAMESPACE_ID" --remote \
  "sync:e:a@b.com" --path /tmp/kv-value.txt
```

- 必须带 `--remote`；wrangler 太旧不认该参数时先升级（`npm i -D wrangler@latest`）。
- 大量键不要用 wrangler 逐条跑：每条一次进程启动，且同样消耗写配额，优先用 3.4 的 bulk。

### 3.6 恢复后校验

1. `curl -sS 'https://yasihub.com/api/health'`：应返回 `ok:true, kv:true`
   （只读探测，不消耗 KV 写配额）。生产环境**禁止**匿名 `?deep=1` 写自检：该路径会返回
   403 `forbidden`，不是故障；仅非生产且配了 `HEALTH_KEY` 并带 `X-Health-Key` 时才允许。
2. 后台/管理端抽查：账号数量、VIP 列表、订单计数与备份前一致。
3. 抽 2 个测试账号登录并拉一次同步；确认 `sync:` 与 `meta:` 的 ts/hash 对得上。
4. 恢复完成后才允许重新开放写入；告知客户端刷新/重新登录，避免本地旧缓存反向覆盖。
5. 把本次恢复的快照文件名、行数、校验结果写进下面的演练/操作记录。

---

## 4. 测试命名空间演练记录模板

复制下表到运维记录（不要放进本仓库），每次演练/真实恢复都填：

```markdown
### KV 恢复演练记录

- 日期（UTC）：
- 操作人：
- 环境：□ 测试 namespace □ 生产
- namespace ID / 名称：
- 使用快照：kv-backup-____.jsonl（UTC 时间、行数、大小）
- 恢复前现状备份：□ 已做，文件：____
- 执行方式：□ REST bulk □ REST 单键 □ wrangler
- 计划恢复键数 / 实际成功数 / 失败数：
- 跳过或人工处理的键（原因）：

| 校验项 | 期望 | 实际 | 结论 |
|---|---|---|---|
| /api/health | ok、kv 均 true（只读，不带 deep） | | |
| 账号总数 | 与快照前一致 | | |
| VIP/订单抽查 | 值与快照一致 | | |
| 测试账号登录 + 同步 | 成功 | | |
| sync/meta 成对 | ts/hash 一致 | | |

- 遇到的问题：
- 改进项（脚本/流程）：
- 结论：□ 通过 □ 有条件通过 □ 不通过
```

演练要点：在测试 namespace 里先随便写 5–10 个带/不带 TTL 的键，跑备份 → 清空 →
回灌 → 按上表校验。确认脚本、URL 编码、bulk 分批、TTL 都走通，再对生产动手。

---

## 5. 频率与保留策略建议

| 数据 | 频率 | 说明 |
|---|---|---|
| 有付费/活跃用户期间 | **每日 1 次** | 低峰（如 UTC 18:00 左右）跑，避免与同步高峰争配额 |
| 冷季 / 用户很少 | **每周 1 次** | 每周固定一天，顺便人工抽查 |
| 重大变更前 | 立即一次 | 改 auth/order/sync、批量删号、迁移 namespace 前必做 |
| 恢复操作前 | 立即一次 | 现状快照，用于回滚 |

保留份数（按文件数，不按体积）：

- 日备份保留最近 **14 份**；周备份保留最近 **8 份**；重大变更前/恢复前快照额外单独留档。
- 合计约覆盖 1 个月 + 2 个月，按实际键量与存储成本调整 N。
- 清理旧备份**只删本地/对象存储文件**，不要在 KV 里「挪一份备份再删旧键」——见下条配额。

免费版配额（Cloudflare KV Free，以控制台当前说明为准）：

- 读 100,000 次/日、写 1,000 次/日、删除 1,000 次/日、list 1,000 次/日、存储 1 GB。
- **删除也占配额**：KV 的 delete 有独立的 1,000 次/日上限，不是「删了就免费」。
  清理 KV 旧数据、删测试键、删错键都会消耗额度；批量清理要分批、算好天数。
- **写也占配额**：PUT 覆盖已有键算一次写；全量恢复超过 1,000 键就必须分日或升级。
- 备份本身消耗读 + list；已在本地删掉的备份文件不消耗 KV 任何配额。
- 恢复时不存在的键只能重新 PUT（算写），没有「从备份直接挂载」的免费通道。

---

## 6. 已知限制与注意

1. KV 是最终一致存储：备份过程中 list 与 get 之间可能有新写入，快照不是严格同一时刻。
   对强一致要求高的场景，只能在停写窗口备份。
2. KV 没有版本历史与回收站：delete 即永久消失，只能靠备份回灌。
3. 备份脚本只覆盖上述 8 个前缀。`fail:`、`ec:`、`ecfail:`、`aiqw:`、`aiqmo:`、
   `explain:`、`health:` 等短 TTL 计数/缓存/内容键不在默认范围；如需备份 `explain:`
   等内容资产，用 `--prefix explain:` 单独导出并单独保管。
   脚本按文本（UTF-8）读取值，当前站点 KV 全部是 JSON/字符串，适用；不要用它备份二进制值。
4. 备份含密码哈希（PBKDF2-SHA256 + salt），但仍属敏感数据：拿到哈希可离线爆破弱密码，
   务必限制访问；不要为了「方便」把备份放进仓库或前端可访问目录。
5. 恢复旧 `user:` 记录会连同旧密码哈希一起回来；若用户后来改过密码，恢复后其新密码失效，
   需要通知重置。涉及安全事件时，优先只回灌必要键，不要整份覆盖。
6. 脚本不做自动重试以外的队列/断点续传；中断后用同一前缀重跑生成新文件，不要拼接两个
   不完整文件冒充完整快照。

---

## 7. 关联：健康探针（OBS-01）

`scripts/check-health.mjs` 用于 Cron/GitHub Actions 判定站点是否健康：

```bash
HEALTH_URL=https://yasihub.com/api/health node scripts/check-health.mjs --timeout 8000 --retries 2
```

- 健康：HTTP 2xx 且 JSON `ok === true`，stdout 一行，退出码 0。
- 不健康（网络失败/超时/非 2xx/`ok !== true`）：stderr 打印原因，退出码 1，可直接触发报警。
- 只输出 status/ok/kv/ts/url，不输出响应体、请求头、环境变量等敏感信息。
- 建议探测频率 1–5 分钟，**不要带 `?deep=1`**：生产环境一律 403，非生产每次 deep 还消耗 2 次 KV 写。
- crontab 示例：

```cron
*/5 * * * * HEALTH_URL=https://yasihub.com/api/health /usr/local/bin/node /path/to/scripts/check-health.mjs >> /tmp/health.log 2>&1
```