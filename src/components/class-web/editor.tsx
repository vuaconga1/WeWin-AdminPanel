"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { dayVN, fieldError, lessonFields, review } from "@/lib/class-web";
import type { detail, status, history } from "@/server/class-web/classes";
import { roleLabels, StaffLine } from "./my-classes";
import { request, clock } from "./request";
import { lostAccess, readError } from "./request";
import { Reader } from "./reader";
import { Skeleton } from "./read-state";
import s from "./style.module.css";

type Detail = Awaited<ReturnType<typeof detail>>;
type DeliveryLog = Awaited<ReturnType<typeof status>>;
type History = Awaited<ReturnType<typeof history>>;
type Changes = Record<string, { value: string; base: string; resolve?: boolean }>;
type Preview = ReturnType<typeof review> & { token: string; values: Record<string, string> };
const tabs = ["Tổng quan", "Điểm danh", "Daily data", "Báo bài", "Mini/Mocktest", "Nhận xét", "Lịch sử"];
const channels: Record<string, string> = {
  PORTAL: "Parent Portal",
  ZALO: "Zalo",
  ATTENDANCE: "Điểm danh trung tâm",
  EMAIL: "Email Office",
  STUDENT: "Student Profile",
  AUDIT: "Nhật ký",
};
const outcomes: Record<string, string> = {
  DONE: "Đã cập nhật",
  FAILED: "Lỗi",
  QUEUED: "Đã xếp hàng",
  UNKNOWN: "Cần đối soát",
  SENT: "Đã gửi",
  SKIPPED: "Bỏ qua",
};
export function Editor({ id }: { id: string }) {
  const url = "/api/my-classes/" + id;
  const [data, setData] = useState<Detail>(),
    [log, setLog] = useState<DeliveryLog>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [day, setDay] = useState(dayVN()),
    [tab, setTab] = useState(0),
    [testId, setTestId] = useState(""),
    [preview, setPreview] = useState<Preview>();
  const [changes, setChanges] = useState<Changes>({}),
    [retry, setRetry] = useState(0),
    [saving, setSaving] = useState(false);
  const [sent, setSent] = useState("");
  const [frozen, setFrozen] = useState(false);
  const [changedElsewhere, setChangedElsewhere] = useState<Detail>();
  const [older, setOlder] = useState<DeliveryLog>();
  const local = useRef<Changes>({}),
    gen = useRef(0),
    inFlight = useRef(false);
  const load = useCallback(async () => {
    const g = ++gen.current;
    try {
      const next = await request<Detail>(url);
      if (g === gen.current && !Object.keys(local.current).length) {
        setData(next);
        if(next.mode!=="READ_ONLY") void request<DeliveryLog>(url+"/status").then(history=>{
          if(g===gen.current)setLog(history);
        }).catch(()=>{if(g===gen.current)setLog(undefined)});
        setError("");
        setFrozen(false);
        setChangedElsewhere(undefined);
      }
    } catch (e) {
      if (g === gen.current) {
        setError(readError(e));
        setData(prev=>prev?.mode==="READ_ONLY" && !lostAccess(e) &&
          new Date(prev.accessUntil).getTime()>Date.now()?prev:undefined);
        setPreview(undefined);
      }
    }
  }, [url]);
  useEffect(()=>{
    if(!data)return;
    const t=setTimeout(()=>{setData(undefined);setLog(undefined);setError("Cần xác minh lại phân công. Vui lòng tải lại.")},
      Math.max(0,new Date(data.accessUntil).getTime()-Date.now()));
    return ()=>clearTimeout(t);
  },[data]);
  useEffect(() => {
    void load();
    const refresh = () => {
      if (!document.hidden && !Object.keys(local.current).length && !inFlight.current) void load();
    };
    const t = setInterval(refresh, 20000);
    document.addEventListener("visibilitychange",refresh);
    return () => {clearInterval(t);document.removeEventListener("visibilitychange",refresh)};
  }, [load]);
  const board = data?.board,
    test = board?.tests.find((t) => t.id === testId) || board?.tests[0];
  const unit = tab === 4 || tab === 5 ? "T:" + (test?.id || "") : "D:" + day;
  const session = data?.sessions.find((x) => x.unit === unit);
  const override = !!data?.manager && !!session?.edition;
  const locked = !!session?.locked || (!!session?.edition && !data?.manager);
  const old = Object.fromEntries((data?.drafts || []).map((d) => [d.key, d.value]));
  const value = (key: string) => changes[key]?.value ?? old[key] ?? board?.values[key] ?? "";
  const pending = Object.keys(changes).length > 0;
  function update(batch: Changes) {
    local.current = batch;
    setChanges(batch);
    setPreview(undefined);
    setSent("");
    setError("");
    setChangedElsewhere(undefined);
    gen.current++;
  }
  function edit(key: string, v: string, resolve = false) {
    const prev = local.current;
    update({
      ...prev,
      [key]: {
        value: v,
        base: prev[key]?.base ?? old[key] ?? board?.values[key] ?? "",
        resolve: resolve || prev[key]?.resolve,
      },
    });
  }
  const save = useCallback(async () => {
    if (!board || inFlight.current || !Object.keys(local.current).length) return;
    const batch = local.current;
    const fields = Object.entries(batch).map(([key, item]) => ({ key, ...item }));
    const invalid = fields.find((f) => fieldError(board, unit, f.key, f.value, override));
    if (invalid) {
      setError(fieldError(board, unit, invalid.key, invalid.value, override));
      return;
    }
    inFlight.current = true;
    setSaving(true);
    try {
      await request(url + "/draft", { cycle: board.cycle, unit, changes: fields }, "PATCH");
      setData((prev) =>
        prev
          ? {
              ...prev,
              drafts: [
                ...prev.drafts.filter((x) => !batch[x.key]),
                ...fields.map((f) => ({ key: f.key, value: f.value, conflict: false })),
              ],
            }
          : prev,
      );
      const next = { ...local.current };
      for (const [k, item] of Object.entries(batch)) {
        if (next[k]?.value === item.value) delete next[k];
        else if (next[k]) next[k] = { ...next[k], base: item.value };
      }
      local.current = next;
      setChanges(next);
      setError("");
      if (!Object.keys(next).length) await load();
    } catch (e) {
      setError((e as Error).message);
      setFrozen(true);
      const g = gen.current;
      try {
        const next = await request<Detail>(url);
        if (g === gen.current && next.board?.cycle === board.cycle) setChangedElsewhere(next);
      } catch {
        /* Keep the unsaved values on this screen. */
      }
    } finally {
      setSaving(false);
      inFlight.current = false;
    }
  }, [board, unit, url, override, load]);
  useEffect(() => {
    if (!pending || saving || error) return;
    const t = setTimeout(() => void save(), 1300);
    return () => clearTimeout(t);
  }, [changes, pending, save, retry, saving, error]);
  useEffect(() => {
    if (!pending) return;
    const prevent = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    const keepEditing = (e: MouseEvent) => {
      if (
        e.target instanceof Element &&
        e.target.closest("a[href]") &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.shiftKey
      ) {
        e.preventDefault();
        e.stopPropagation();
        setSent("Đang có thay đổi chưa lưu. Hãy đợi lưu xong trước khi rời lớp.");
      }
    };
    window.addEventListener("beforeunload", prevent);
    document.addEventListener("click", keepEditing, true);
    return () => {
      window.removeEventListener("beforeunload", prevent);
      document.removeEventListener("click", keepEditing, true);
    };
  }, [pending]);
  async function act(action: string) {
    if (busy || pending || !board || inFlight.current) return;
    const special = action === "unlock" || action === "discard";
    const reason = special
      ? prompt(
          action === "discard"
            ? "Bỏ toàn bộ nháp chờ ghi của lớp, không sửa Sheet. Nhập lý do đã đối soát:"
            : "Lý do mở khóa hoặc sửa quá hạn (ghi nhật ký):",
        )?.trim()
      : undefined;
    if (special && !reason) return;
    inFlight.current = true;
    gen.current++;
    setBusy(true);
    setError("");
    try {
      const result = await request<Preview>(url + "/" + action, {
        unit,
        cycle: board.cycle,
        token: preview?.token,
        reason,
      });
      if (action === "preview") setPreview(result);
      else {
        setPreview(undefined);
        setSent(
          action === "publish"
            ? "Đã tiếp nhận lượt gửi. Xem tiến độ từng kênh bên dưới."
            : action === "discard"
              ? "Đã bỏ nháp chờ ghi."
              : "Đã mở khóa, có ghi nhật ký.",
        );
        await load();
      }
    } catch (e) {
      setError((e as Error).message);
      setPreview(undefined);
    } finally {
      setBusy(false);
      inFlight.current = false;
    }
  }
  if (!data && !error) return <Skeleton label="Đang mở lớp…"/>;
  if (!data)
    return (
      <p role="status" className={s.block}>
        {error || "Đang mở lớp…"} {error && <button onClick={load}>Tải lại</button>}
      </p>
    );
  if(data.mode==="READ_ONLY" || (!data.canEdit && !data.canPublish))
    return <Reader data={data} reload={load} error={error}/>;
  const stale = !data.updatedAt || Date.now() - new Date(data.updatedAt).getTime() > 300000;
  const disabled = !data.canEdit || locked || busy || !!preview || stale;
  const blocked = (key: string) => disabled || !board || !!fieldError(board, unit, key, "", override);
  const students = data.roster.filter((r) => board?.members.includes(r.code));
  const cols =
    tab === 1
      ? ["att"]
      : tab === 2
        ? ["daily"]
        : tab === 4
          ? test?.skills.map((_, i) => String(i)) || []
          : ["C", "D", "E", "F", "G", "H", "I"];
  const labels =
    tab === 1
      ? ["Trạng thái"]
      : tab === 2
        ? ["Điểm / nhận xét"]
        : tab === 4
          ? test?.skills || []
          : board?.feedback || [];
  const keyFor = (i: number, j: number) =>
    (tab === 5 ? "F" : unit) + ":" + cols[j] + ":" + students[i].code;
  const attendance = students.map((r) => value("D:" + day + ":att:" + r.code));
  const dirty = data.drafts.length || data.jobs.some((j) => j.kind === "WRITE" && j.state !== "REVIEW");
  const canSend =
    board &&
    (!unit.startsWith("T:") || test) &&
    !locked &&
    !pending &&
    !dirty &&
    !busy &&
    !data.issue &&
    !stale;
  const displayedLog = older || log;
  const displayUnit = (key: string) =>
    key.startsWith("D:")
      ? "Buổi " + key.slice(2).split("-").reverse().join("/")
      : board?.tests.find((t) => key === "T:" + t.id)?.label || "Bài kiểm tra đã lưu";
  function paste(e: React.ClipboardEvent, i: number, j: number) {
    const raw = e.clipboardData.getData("text").replace(/\r/g, "").replace(/\n$/, "");
    if (!raw.includes("\t") && !raw.includes("\n")) return;
    e.preventDefault();
    const next = { ...local.current };
    const rows = raw.split("\n").map((row) => row.split("\t"));
    for (const [r, row] of rows.entries())
      for (const [c, val] of row.entries()) {
        if (!students[i + r] || !cols[j + c] || blocked(keyFor(i + r, j + c))) {
          setError("Vùng dán vượt bảng hoặc có ô đã khóa.");
          return;
        }
        const k = keyFor(i + r, j + c);
        next[k] = { value: val, base: next[k]?.base ?? value(k) };
      }
    update(next);
  }
  return (
    <>
      <div className={s.head}>
        <div>
          <small>
            {data.code} · {data.branch} · {data.roster.length} học viên
          </small>
          <h1>{data.name}</h1>
          <p>
            {roleLabels(data.roles) || "Quản lý"} · {data.schedule}
          </p>
        </div>
        <label>
          Ngày học{" "}
          <input
            type="date"
            value={day}
            max={dayVN()}
            disabled={pending || busy}
            onChange={(e) => {
              if (e.target.value) {
                setDay(e.target.value);
                setPreview(undefined);
                setSent("");
              }
            }}
          />
        </label>
      </div>
      <div className={s.tabs}>
        {tabs.map((name, i) => (
          <button
            key={name}
            disabled={pending || busy}
            aria-pressed={tab === i}
            onClick={() => {
              setTab(i);
              setPreview(undefined);
              setSent("");
            }}
          >
            {name}
          </button>
        ))}
      </div>
      {error && (
        <p role="alert">
          {error}{" "}
          {pending && (
            <>
              <button
                onClick={() => {
                  setError("");
                  setRetry(retry + 1);
                }}
              >
                Thử lưu lại
              </button>{" "}
              <button
                onClick={() => {
                  if (confirm("Bỏ phần chưa lưu trên máy này và tải lại?")) {
                    update({});
                    void load();
                  }
                }}
              >
                Bỏ nháp chưa lưu
              </button>
            </>
          )}
        </p>
      )}
      {data.issue && <p role="alert">{data.issue}</p>}
      {stale && board && (
        <p className={s.warn}>
          Dữ liệu lớp chưa được xác minh lại. Tạm dừng nhập và gửi cho tới khi đọc được Sheet.{" "}
          <button onClick={load}>Kiểm tra lại</button>
        </p>
      )}
      {pending && frozen && (
        <p className={s.warn}>
          Bản nhập của bạn vẫn còn trên màn hình. Nếu ô đã đổi, chỉ bỏ nháp khi đã đối chiếu và lưu lại
          nội dung cần giữ.
        </p>
      )}
      {pending &&
        changedElsewhere &&
        Object.entries(changes).map(([key, item]) => {
          const actual =
            changedElsewhere.drafts.find((d) => d.key === key)?.value ??
            changedElsewhere.board?.values[key] ??
            "";
          if (item.base === actual) return null;
          return (
            <div className={s.block} key={key}>
              <b>Thay đổi đồng thời · {key}</b>
              <p>
                Đã lưu: {actual || "(trống)"} · Bạn nhập: {item.value || "(trống)"}
              </p>
              <button
                onClick={() => {
                  setData(changedElsewhere);
                  const next = { ...changes };
                  delete next[key];
                  update(next);
                }}
              >
                Dùng bản đã lưu
              </button>{" "}
              <button
                onClick={() => {
                  setData(changedElsewhere);
                  update({ ...changes, [key]: { base: actual, value: item.value } });
                }}
              >
                Giữ bản của tôi
              </button>
            </div>
          );
        })}
      {data.jobs.some((j) => j.kind === "PUBLISH" && j.state !== "REVIEW") && (
        <p role="status">Đang xử lý phát hành. Không bấm gửi lại trên Sheet.</p>
      )}
      {data.jobs.some((j) => j.kind === "PUBLISH" && j.state === "REVIEW") && (
        <p className={s.warn}>Có lượt phát hành cần Academic đối soát. Xem nhật ký bên dưới.</p>
      )}
      {data.canDiscard && data.manager && board && (data.issue || data.drafts.length > 0) && (
        <button disabled={busy || pending} onClick={() => act("discard")}>
          Đối soát và bỏ nháp chờ ghi
        </button>
      )}
      {data.drafts
        .filter(
          (x) =>
            x.conflict &&
            (x.key.startsWith(unit + ":") || (unit.startsWith("T:") && x.key.startsWith("F:"))),
        )
        .map((d) => (
          <div key={d.key} className={s.block}>
            <b>Khác dữ liệu Sheet · {d.key}</b>
            <p>
              Sheet: {board?.values[d.key] || "(trống)"} · Web: {d.value || "(trống)"}
            </p>
            <button disabled={disabled} onClick={() => edit(d.key, board?.values[d.key] || "", true)}>
              Dùng bản Sheet
            </button>{" "}
            <button disabled={disabled} onClick={() => edit(d.key, d.value, true)}>
              Giữ bản web
            </button>
          </div>
        ))}
      {tab === 6 ? (
        <HistoryPanel url={url} />
      ) : !board ? (
        <div className={s.block}>
          Chưa có dữ liệu lớp. Connector sẽ đọc khi lớp được mở.{" "}
          <button onClick={load}>Kiểm tra lại</button>
        </div>
      ) : (
        <>
          <section className={s.block}>
            <div className={s.tools}>
              <h2>{tabs[tab]}</h2>
              {(tab === 4 || tab === 5) && (
                <label>
                  Bài kiểm tra{" "}
                  <select
                    disabled={pending || busy}
                    value={test?.id || ""}
                    onChange={(e) => {
                      setTestId(e.target.value);
                      setPreview(undefined);
                      setSent("");
                    }}
                  >
                    {board.tests.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {tab === 1 && (
                <button
                  disabled={
                    !students.length || blocked(keyFor(0, 0)) || !board.attendance.includes("Đúng giờ")
                  }
                  onClick={() => {
                    for (const [i] of students.entries())
                      if (!value(keyFor(i, 0))) edit(keyFor(i, 0), "Đúng giờ");
                  }}
                >
                  Đúng giờ cho ô trống
                </button>
              )}
            </div>
            {tab === 0 && (
              <>
                <StaffLine staff={data.staff} />
                <div className={s.tools}>
                  {board.attendance.map((a) => (
                    <span key={a}>
                      {a}: <b>{attendance.filter((v) => v === a).length}</b>
                    </span>
                  ))}
                  <span>
                    Chưa điểm danh: <b>{attendance.filter((v) => !v).length}</b>
                  </span>
                </div>
                <p>
                  {lessonFields.some((_, i) => value(unit + ":lesson:" + i))
                    ? "Đã nhập báo bài"
                    : "Chưa nhập báo bài"}{" "}
                  · {board.zalo ? "Có hàng chờ Zalo" : "Không tạo Zalo hằng buổi"}
                </p>
                <p>
                  Học viên đã đối chiếu: {students.length}/{data.roster.length}
                </p>
                {data.roster.map((r) => (
                  <div key={r.code} className={s.roster}>
                    <span>
                      <b>{r.name}</b>
                      <small>{r.code}</small>
                    </span>
                    <span>
                      {board.members.includes(r.code)
                        ? value(unit + ":att:" + r.code) || "Chưa điểm danh"
                        : "Cần đối chiếu"}
                    </span>
                  </div>
                ))}
              </>
            )}
            {tab === 3 && (
              <div className={s.lessons}>
                {lessonFields.map((label, i) => {
                  const k = unit + ":lesson:" + i;
                  return (
                    <label key={k}>
                      {label}
                      <textarea
                        rows={3}
                        disabled={blocked(k)}
                        value={value(k)}
                        onChange={(e) => edit(k, e.target.value)}
                      />
                    </label>
                  );
                })}
              </div>
            )}
            {tab !== 0 && tab !== 3 && (
              <>
                {tab >= 4 && !test && <p>Chưa có nhóm bài kiểm tra hợp lệ trong mẫu lớp.</p>}
                {!students.length && <p>Không có học viên khớp bảng lớp. Liên hệ Academic.</p>}
                <div className={s.scroll}>
                  <table>
                    <thead>
                      <tr>
                        <th>Học viên</th>
                        {labels.map((label, j) => (
                          <th key={j}>{label}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {students.map((r, i) => (
                        <tr key={r.code}>
                          <th scope="row">
                            {r.name}
                            <small>{r.code}</small>
                          </th>
                          {cols.map((col, j) => {
                            const k = keyFor(i, j),
                              v = value(k),
                              label = r.name + " · " + labels[j];
                            const props = {
                              "aria-label": label,
                              value: v,
                              disabled: blocked(k) || (tab >= 4 && !test),
                              onChange: (
                                e: React.ChangeEvent<
                                  HTMLSelectElement | HTMLInputElement | HTMLTextAreaElement
                                >,
                              ) => edit(k, e.target.value),
                            };
                            return (
                              <td key={col}>
                                <span className={s.mobile}>{labels[j]}</span>
                                {tab === 1 ? (
                                  <select {...props}>
                                    <option value="">Chưa điểm danh</option>
                                    {board.attendance.map((a) => (
                                      <option key={a}>{a}</option>
                                    ))}
                                  </select>
                                ) : tab === 5 ? (
                                  <textarea
                                    rows={3}
                                    {...props}
                                    onPaste={(e) => {
                                      if (e.clipboardData.getData("text").includes("\t")) paste(e, i, j);
                                    }}
                                  />
                                ) : (
                                  <input
                                    {...props}
                                    onPaste={(e) => paste(e, i, j)}
                                    placeholder={tab === 4 ? "Điểm/tổng" : ""}
                                  />
                                )}
                                {changes[k] && (
                                  <small role="alert">{fieldError(board, unit, k, v, override)}</small>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>
          <div className={s.tools}>
            <p role="status">
              {locked
                  ? "Đã khóa"
                  : saving
                    ? "Đang lưu…"
                    : pending
                      ? "Có thay đổi chưa lưu"
                      : dirty
                        ? "Đã lưu web · Chờ ghi Sheet"
                        : "Đã đọc Sheet: " + clock(data.updatedAt)}
            </p>
            {data.canEdit && data.manager &&
              (locked || (unit.startsWith("D:") && day < dayVN() && !override)) && (
                <button disabled={busy || pending} onClick={() => act("unlock")}>
                  Mở khóa / sửa quá hạn
                </button>
              )}
            {data.canPublish && !preview && !locked && (
              <button className={s.primary} disabled={!canSend} onClick={() => act("preview")}>
                {tab >= 4 ? "Kiểm tra điểm và nhận xét" : "Kiểm tra báo bài"}
              </button>
            )}
          </div>
          {sent && <p role="status">{sent}</p>}
          {preview && (
            <section className={s.block}>
              <h2>Xác nhận gửi cả lớp</h2>
              <p>
                {test && tab >= 4 ? test.label : day} · {preview.included.length} học viên ·{" "}
                {preview.zalo ? "Có tạo hàng chờ Zalo" : "Không tạo Zalo"}
              </p>
              {preview.skipped.length > 0 && (
                <p className={s.warn}>
                  Bỏ qua (chưa xác minh hoặc chưa có điểm): {preview.skipped.join(", ")}
                </p>
              )}
              {preview.problems.map((p, i) => (
                <p role="alert" key={i}>
                  {p}
                </p>
              ))}
              {tab < 4 &&
                lessonFields.map((label, i) => (
                  <p key={i}>
                    {label}: {preview.values[unit + ":lesson:" + i] || "—"}
                  </p>
                ))}
              <details>
                <summary>Học viên và dữ liệu sẽ gửi</summary>
                {students
                  .filter((x) => preview.included.includes(x.code))
                  .map((r) => (
                    <div key={r.code} className={s.person}>
                      <b>
                        {r.name} · {r.code}
                      </b>
                      <p>
                        {tab >= 4
                          ? test?.skills
                              .map(
                                (label, i) =>
                                  label + ": " + (preview.values[unit + ":" + i + ":" + r.code] || "—"),
                              )
                              .join(" · ")
                          : [
                              preview.values[unit + ":att:" + r.code],
                              preview.values[unit + ":daily:" + r.code],
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                      </p>
                      {tab >= 4 &&
                        board.feedback.map((label, i) => (
                          <p key={i}>
                            {label}: {preview.values["F:" + "CDEFGHI"[i] + ":" + r.code] || "—"}
                          </p>
                        ))}
                    </div>
                  ))}
              </details>
              <p>Chỉ gửi ở một nơi. Nếu đã gửi trên Sheet, không gửi lại ở đây.</p>
              <div className={s.tools}>
                <button onClick={() => setPreview(undefined)}>Quay lại</button>
                <button
                  className={s.primary}
                  disabled={!data.canPublish || busy || !!preview.problems.length || data.mode !== "SEND"}
                  onClick={() => act("publish")}
                >
                  {data.mode !== "SEND"
                    ? "Chưa bật gửi"
                    : tab >= 4
                      ? "Gửi điểm và nhận xét cho tất cả học viên"
                      : "Gửi dữ liệu ngày về + tạo Zalo"}
                </button>
              </div>
            </section>
          )}
        </>
      )}
      {displayedLog && displayedLog.pub.length > 0 && (
        <section className={s.block}>
          <h2>Nhật ký phát hành</h2>
          {displayedLog.pub.map((x) => (
            <details key={x.id}>
              <summary>
                {displayUnit(x.unit)} · {clock(x.createdAt)}
                {x.edition ? " · Đính chính" : ""}
              </summary>
              {displayedLog.deliveries
                .filter((d) => d.publicationId === x.id)
                .map((d) => (
                  <p key={d.channel + d.recipient}>
                    {channels[d.channel]} · {d.recipient}: {outcomes[d.state]}{" "}
                    {d.channel === "ZALO" && /^[a-f0-9]{32}$/i.test(d.detail) ? "" : d.detail}
                  </p>
                ))}
              <Published url={url} publication={x.id} />
            </details>
          ))}
          {older && <button onClick={() => setOlder(undefined)}>Mới nhất</button>}
          {displayedLog.pub.length === 30 && (
            <button
              onClick={async () => {
                try {
                  const more = await request<DeliveryLog>(
                    url + "/status?cursor=" + displayedLog.pub.at(-1)?.id,
                  );
                  if (more.pub.length) setOlder(more);
                  else setSent("Đã xem hết các lượt phát hành.");
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            >
              Xem lượt cũ hơn
            </button>
          )}
        </section>
      )}
    </>
  );
}
function Published({ url, publication }: { url: string; publication: string }) {
  const [lines, setLines] = useState<string[]>([]);
  return (
    <>
      <button
        onClick={async () => {
          try {
            const item = await request<DeliveryLog>(url + "/status?publication=" + publication);
            const data = item.record?.snapshot as {
              values: Record<string, string>;
              unit: string;
              test?: { label: string; skills: string[] };
              roster: { name: string; code: string }[];
            };
            const view: string[] = [];
            if (data.test) view.push(data.test.label);
            else
              lessonFields.forEach((label, i) =>
                view.push(label + ": " + (data.values[data.unit + ":lesson:" + i] || "—")),
              );
            for (const r of data.roster) {
              view.push(r.name + " (" + r.code + ")");
              if (data.test) {
                view.push(
                  data.test.skills
                    .map((v, i) => v + ": " + (data.values[data.unit + ":" + i + ":" + r.code] || "—"))
                    .join(" · "),
                );
                for (const [i, label] of [
                  "Nghe",
                  "Nói",
                  "Đọc và viết",
                  "Bài tập",
                  "Tham gia",
                  "Hướng cải thiện",
                  "Tổng quan",
                ].entries()) {
                  const v = data.values["F:" + "CDEFGHI"[i] + ":" + r.code];
                  if (v) view.push(label + ": " + v);
                }
              } else
                view.push(
                  [data.values[data.unit + ":att:" + r.code], data.values[data.unit + ":daily:" + r.code]]
                    .filter(Boolean)
                    .join(" · "),
                );
            }
            setLines(view);
          } catch (e) {
            setLines([(e as Error).message]);
          }
        }}
      >
        Xem bản phát hành
      </button>
      {lines.map((line, i) => (
        <p key={i}>{line}</p>
      ))}
    </>
  );
}
function HistoryPanel({ url }: { url: string }) {
  const [section, setSection] = useState("attendance"),
    [period, setPeriod] = useState("legacy"),
    [source, setSource] = useState<History>(),
    [error, setError] = useState("");
  useEffect(() => {
    let valid = true;
    setSource(undefined);
    setError("");
    request<History>(url + "/history?section=" + section + "&period=" + period)
      .then((h) => {
        if (valid) {
          if (h.periods.length && !h.periods.includes(period)) setPeriod(h.periods[0]);
          else setSource(h);
        }
      })
      .catch((e) => {
        if (valid) setError(e.message);
      });
    return () => {
      valid = false;
    };
  }, [section, period, url]);
  const tables = source?.data?.payload as
    { title: string; columns: string[]; rows: string[][] }[] | undefined;
  return (
    <section className={s.block}>
      <div className={s.tools}>
        <h2>Lịch sử</h2>
        <select
          aria-label="Dữ liệu lưu"
          value={section}
          onChange={(e) => {
            setSection(e.target.value);
            setPeriod("legacy");
          }}
        >
          {["attendance", "daily", "lessons", "tests"].map((k, i) => (
            <option key={k} value={k}>
              {tabs[i + 1]}
            </option>
          ))}
        </select>
        <select aria-label="Kỳ lưu" value={period} onChange={(e) => setPeriod(e.target.value)}>
          {source?.periods.map((p) => (
            <option key={p} value={p}>
              {p === "legacy" ? "Kỳ cũ" : p}
            </option>
          ))}
        </select>
      </div>
      {error || (!source ? "Đang tải…" : !tables?.length ? "Chưa có dữ liệu đã lưu." : "")}
      {source?.data?.status === "error" && (
        <p role="alert">Lỗi nguồn, chỉ hiện bản lưu gần nhất nếu có.</p>
      )}
      {tables?.map((t, i) => (
        <div key={i} className={s.scroll}>
          <h3>{t.title}</h3>
          <table className={s.history}>
            <thead>
              <tr>
                {t.columns.map((c, j) => (
                  <th key={j}>{c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {t.rows.map((r, j) => (
                <tr key={j}>
                  {r.map((c, m) => (
                    <td key={m}>{c}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </section>
  );
}
