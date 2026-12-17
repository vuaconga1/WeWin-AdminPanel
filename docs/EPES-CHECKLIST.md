# EPES WeWIN — Adoption Checklist (Done)

Checklist áp dụng [`EPES-WeWIN-Standard.md`](./EPES-WeWIN-Standard.md) cho **WeWin-AdminPanel**.  
Dùng khi onboard agent / review PR performance. Chi tiết cấu trúc: [`PROJECT_STRUCTURE.md`](./PROJECT_STRUCTURE.md) · Data/API: [`DATA_AND_API.md`](./DATA_AND_API.md).

**Trạng thái:** hoàn tất cho profile **B (VPS + PostgreSQL local)** của repo này — Superdata VPS + Postgres 18 (`wewin_admin`).

---

## 1. Thin shell & soft-nav

| Mục | Trạng thái | Ghi chú |
|---|---|---|
| Root `layout.tsx` không DB/auth nặng | Done | Chỉ font + `NavigationProgress` |
| Session HMAC và quyền hiện tại | Done | `src/lib/session.ts` đọc tài khoản và cấu hình Workspace theo khóa chính, dùng React cache trong request |
| `cachedFetch` dashboard / product panels | Done | TTL 30–45s |
| `cachedFetch` workspace board | Done | Description hydrate riêng |
| `cachedFetch` tickets / auth-logs | Done | Invalidate sau mutate; danh sách tài khoản đọc `no-store`, refresh khi focus/visible và sau CRUD |
| Poll ≥ 10s, không `force` mỗi tick, pause khi tab ẩn | Done | Shell + task notifications 60s |
| `next/dynamic` chunk màn nặng | Done | workspace, tickets, admin, product panels |

---

## 2. Database & Prisma

| Mục | Trạng thái | Ghi chú |
|---|---|---|
| Prisma singleton | Done | `src/lib/db.ts` |
| Lean `select` list hot paths | Done | Tickets, users, placement, fastbots, workspace board |
| Workspace bỏ Text `description` trên board | Done | `GET /api/workspace/descriptions` |
| Chinese `COUNT(DISTINCT)` thay `groupBy` unbounded | Done | + index `(source, studentName)` |
| Academic: metrics persist theo ngày + overview TTL | Done | `section=metrics`; fallback nếu stale |
| Academic live payload chỉ class thiếu metrics | Done | Inactive / same-day metrics bỏ qua |
| Index migration EPES | Done | `20261210040000_epes_perf_indexes` |
| `pg.Pool({ max: 1 })` sale/working-schedule | Done | Connection budget VPS Postgres |

---

## 3. API, cache headers, outbound

| Mục | Trạng thái | Ghi chú |
|---|---|---|
| Private APIs `Cache-Control` | Done | Login/logout + hầu hết route |
| Read aggregate `max-age` ngắn | Done | dashboard / placement / attempts |
| Hub BFF timeout | Done | 10–12s |
| DailyTalk hub TTL + inflight dedupe | Done | 30s in-process |
| Google Drive timeout + cron concurrency/deadline | Done | 8s / batch 5 / 50s |
| Fastbots webhook batch `$transaction` | Done | Không N+1 tuần tự |
| Zod + auth guards trên write/list | Done | Theo `api-auth` + schemas domain |

---

## 4. Docs & agent entry

| File | Vai trò |
|---|---|
| `AGENTS.md` | Entry đầu tiên cho agent |
| `docs/EPES-WeWIN-Standard.md` | Chuẩn bắt buộc |
| `docs/PROJECT_STRUCTURE.md` | Cây repo / ranh giới module |
| `docs/DATA_AND_API.md` | Prisma + API + cache contracts |
| `docs/FRONTEND_DESIGN.md` | UI tokens |
| `docs/EPES-CHECKLIST.md` | File này — trạng thái adopt |
| `.cursor/rules/*.mdc` | Rules always-apply |

---

## 5. Việc cố ý không làm (ngoài scope / rủi ro logic)

- Microservice / Redis bắt buộc — chưa có workload đòi hỏi.
- Persist academic metrics không theo ngày (tracking phụ thuộc “hôm nay”) — đã chọn persist **theo ngày Bangkok** + fallback.
- Soft `take` cứng trên toàn bộ workspace board — rủi ro ẩn task; org nhỏ, giữ unbounded + lean columns.
- Gộp 2 HTTP DailyTalk overview+activity thành 1 — cần đổi hub API phía DailyTalk.
- Đo Core Web Vitals field / k6 capacity report — vận hành sản phẩm, không phải code gate trong PR này.

---

## 6. Trước deploy production

1. `npx prisma migrate deploy` (nếu môi trường chưa có `20261210040000_epes_perf_indexes`).
2. `npm run typecheck` · `npm run build` (local hoặc trên VPS trong `scripts/vps-deploy.sh`).
3. Deploy theo [`DEPLOY-VPS.md`](./DEPLOY-VPS.md): push `main` → `bash /var/www/wewin-admin/scripts/vps-deploy.sh`.
4. Smoke: login → soft-nav giữa Home / product / workspace / tickets → mở sửa task (description hydrate) → academic sync vẫn ghi metrics.
