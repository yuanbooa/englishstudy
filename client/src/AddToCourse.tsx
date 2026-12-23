// 词库详情「加入课程」：词库是数据底座，练习以课程为准——
// 从详情把条目加进一门我的课程（只加引用，不复制词条与进度），
// 想练就去课程。内置课程按规则生成，不在此列。
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { GraduationCap, Plus } from "lucide-react";
import { useState } from "react";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api } from "./api";
import { todayLocal, tzOffsetMinutes } from "./shared";

const FIELDS = actionFields<typeof Actions>();

export function AddToCourseButton({
  kind,
  itemId,
  title,
}: {
  kind: "word" | "chunk" | "pattern" | "custom";
  itemId: string;
  title: string;
}) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [notice, setNotice] = useState("");
  const coursesQuery = useQuery({
    queryKey: ["courses", todayLocal()],
    queryFn: () =>
      api.listCourses({
        localDate: todayLocal(),
        tzOffsetMinutes: tzOffsetMinutes(),
      }),
    enabled: open,
  });
  const customCourses = (coursesQuery.data?.courses ?? []).filter(
    (c) => c.type === "custom" && !c.archived,
  );
  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["courses"] });
    queryClient.invalidateQueries({ queryKey: ["course-detail"] });
    queryClient.invalidateQueries({ queryKey: ["course-today"] });
  };
  const add = useMutation({
    mutationFn: (courseId: string) =>
      api.addItemToCourse({ courseId, kind, itemId }),
    onSuccess: (res) => {
      invalidate();
      setNotice(
        res.alreadyIn
          ? `已在「${res.courseName}」里`
          : `已加入「${res.courseName}」，去课程里练`,
      );
      setOpen(false);
    },
    onError: (e) => setNotice(`加入失败：${e.message}`),
  });
  const create = useMutation({
    mutationFn: (name: string) =>
      api.createCustomCourse({ name, item: { kind, itemId } }),
    onSuccess: (_res, name) => {
      invalidate();
      setNotice(`已新建「${name}」并加入，去课程里练`);
      setNewName("");
      setOpen(false);
    },
    onError: (e) => setNotice(`新建失败：${e.message}`),
  });
  const busy = add.isPending || create.isPending;
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <button
        type="button"
        aria-expanded={open}
        aria-label={`把 ${title} 加入课程`}
        onClick={() => {
          setNotice("");
          setOpen((v) => !v);
        }}
        className="inline-flex min-h-12 items-center gap-1.5 rounded-[14px] bg-[var(--surface)] px-4 py-2.5 text-sm font-semibold text-[var(--accent)]"
      >
        <GraduationCap size={16} /> 加入课程
      </button>
      {notice && (
        <span className="text-sm text-[var(--dim)]" role="status">
          {notice}
        </span>
      )}
      {open && (
        <span className="block w-full min-w-[260px] rounded-[14px] bg-[var(--surface)] p-3">
          {coursesQuery.isPending ? (
            <span className="block text-sm text-[var(--dim)]">读取课程…</span>
          ) : coursesQuery.error ? (
            <span className="block text-sm text-[var(--danger)]">
              读取失败：{coursesQuery.error.message}
            </span>
          ) : customCourses.length > 0 ? (
            <span className="flex flex-wrap gap-1.5">
              {customCourses.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  disabled={busy}
                  aria-label={`加入课程 ${c.name}`}
                  onClick={() => add.mutate(c.id)}
                  className="min-h-11 rounded-full bg-[var(--fill)] px-3.5 py-2 text-sm font-semibold disabled:opacity-50"
                >
                  {c.name}
                </button>
              ))}
            </span>
          ) : (
            <span className="block text-sm text-[var(--dim)]">
              还没有我的课程，新建一门：
            </span>
          )}
          <span className="mt-2 flex items-center gap-1.5">
            <input
              {...FIELDS.createCustomCourse.name}
              aria-label="新课程名称"
              value={newName}
              placeholder="新课程名称"
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && newName.trim() && !busy) {
                  create.mutate(newName.trim());
                }
              }}
              className="min-h-11 min-w-0 flex-1 rounded-[10px] bg-[var(--fill)] px-3 py-2 text-[15px] outline-none"
            />
            <button
              type="button"
              disabled={busy || !newName.trim()}
              aria-label="新建课程并加入"
              onClick={() => create.mutate(newName.trim())}
              className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-[10px] bg-[var(--accent)] px-3 py-2 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-50"
            >
              <Plus size={15} /> 新建并加入
            </button>
          </span>
        </span>
      )}
    </span>
  );
}
