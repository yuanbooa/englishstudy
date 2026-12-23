// 收藏星标（地基 starred 语义归还）：与生熟本独立，只写 starred 列。
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Star } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "./api";

export type StarKind = "word" | "chunk" | "pattern" | "custom";

export function StarButton({
  kind,
  id,
  starred,
  title,
  size = 20,
}: {
  kind: StarKind;
  id: string;
  starred: boolean;
  title: string;
  size?: number;
}) {
  const queryClient = useQueryClient();
  const [value, setValue] = useState(starred);
  useEffect(() => setValue(starred), [starred, kind, id]);
  const toggle = useMutation({
    mutationFn: (next: boolean) => api.setItemStarred({ kind, id, starred: next }),
    onSuccess: (res) => {
      setValue(res.starred);
      queryClient.invalidateQueries({ queryKey: ["library"] });
      queryClient.invalidateQueries({ queryKey: ["course-detail"] });
      queryClient.invalidateQueries({ queryKey: ["courses"] });
    },
    onError: () => setValue(starred),
  });
  return (
    <button
      type="button"
      aria-pressed={value}
      aria-label={value ? `取消收藏 ${title}` : `收藏 ${title}`}
      disabled={toggle.isPending}
      onClick={(e) => {
        e.stopPropagation();
        const next = !value;
        setValue(next);
        toggle.mutate(next);
      }}
      className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full text-[var(--amber)] disabled:opacity-50"
    >
      <Star size={size} fill={value ? "currentColor" : "none"} aria-hidden="true" />
    </button>
  );
}
