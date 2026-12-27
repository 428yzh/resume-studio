import { useState } from "react";
import type { Skill } from "@core/models/skill";

export interface CategoryGroup {
  name: string;
  skills: Skill[];
}

interface Props {
  groups: CategoryGroup[];
  /** 游客：可看，改名 / 拖动 / 加分类都要登录 */
  canEdit: boolean;
  onOpen: (skill: Skill) => void;
  onRename: (from: string, to: string) => void;
  onAdd: (name: string) => void;
  onMove: (skillId: number, toCategory: string) => void;
}

/** 「按分类」看板：分类竖排两列，技能可在分类间拖拽，分类名可改名、可加空分类 */
export default function CategoryBoard({ groups, canEdit, onOpen, onRename, onAdd, onMove }: Props) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [adding, setAdding] = useState(false);
  const [addValue, setAddValue] = useState("");
  const [dragOver, setDragOver] = useState<string | null>(null);

  const commitRename = (from: string) => {
    const to = renameValue.trim();
    setRenaming(null);
    if (to && to !== from) onRename(from, to);
  };
  const commitAdd = () => {
    const name = addValue.trim();
    setAdding(false);
    setAddValue("");
    if (name) onAdd(name);
  };

  return (
    <div className="mt-4">
      {canEdit && (
        <div className="mb-3 flex items-center gap-2">
          {adding ? (
            <input
              autoFocus
              value={addValue}
              onChange={(e) => setAddValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") commitAdd();
                if (e.key === "Escape") { setAdding(false); setAddValue(""); }
              }}
              onBlur={commitAdd}
              placeholder="新分类名"
              className="w-40 rounded-lg border border-hairline bg-canvas px-3 py-1.5 text-[12.5px] outline-none focus:border-blue"
            />
          ) : (
            <button
              onClick={() => setAdding(true)}
              className="rounded-full border border-hairline px-3 py-1 text-[11.5px] text-slate transition-colors hover:text-ink"
            >
              ＋ 添加分类
            </button>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2">
        {groups.map((g) => {
          const over = dragOver === g.name;
          return (
            <div
              key={g.name}
              data-cat={g.name}
              onDragOver={(e) => { if (canEdit) { e.preventDefault(); setDragOver(g.name); } }}
              onDragLeave={() => setDragOver((d) => (d === g.name ? null : d))}
              onDrop={(e) => {
                if (!canEdit) return;
                e.preventDefault();
                setDragOver(null);
                const id = Number(e.dataTransfer.getData("text/plain"));
                if (id) onMove(id, g.name);
              }}
              className={`rounded-xl border p-3 transition-colors ${over ? "border-blue bg-blue-light/40" : "border-hairline bg-canvas"}`}
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                {renaming === g.name ? (
                  <input
                    autoFocus
                    value={renameValue}
                    onChange={(e) => setRenameValue(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") commitRename(g.name);
                      if (e.key === "Escape") setRenaming(null);
                    }}
                    onBlur={() => commitRename(g.name)}
                    className="min-w-0 flex-1 rounded-md border border-hairline bg-canvas px-2 py-1 text-[12.5px] outline-none focus:border-blue"
                  />
                ) : (
                  <div className="flex min-w-0 items-center gap-1.5">
                    <h4 className="truncate text-[12.5px] font-semibold text-ink">{g.name}</h4>
                    <span className="shrink-0 text-[10.5px] tabular-nums text-muted">{g.skills.length}</span>
                    {canEdit && (
                      <button
                        onClick={() => { setRenaming(g.name); setRenameValue(g.name); }}
                        title="修改分类名"
                        aria-label={`修改分类名 ${g.name}`}
                        className="shrink-0 text-[11px] text-muted transition-colors hover:text-ink"
                      >
                        ✎
                      </button>
                    )}
                  </div>
                )}
              </div>

              <ul className="space-y-1.5">
                {g.skills.map((s) => {
                  const sum = s.graph_summary ?? null;
                  return (
                    <li key={s.id}>
                      <button
                        draggable={canEdit}
                        onDragStart={(e) => {
                          if (!canEdit) return;
                          e.dataTransfer.setData("text/plain", String(s.id));
                          e.dataTransfer.effectAllowed = "move";
                        }}
                        onClick={() => onOpen(s)}
                        className={`flex w-full items-center justify-between gap-2 rounded-lg border border-hairline/70 bg-canvas px-2.5 py-1.5 text-left transition-colors hover:border-hairline hover:bg-surface ${canEdit ? "cursor-grab active:cursor-grabbing" : ""}`}
                      >
                        <span className="min-w-0 truncate text-[12.5px] font-medium text-ink" title={s.notes || undefined}>
                          {s.name}
                        </span>
                        <span className="shrink-0 whitespace-nowrap text-[10px] tabular-nums text-muted">
                          {!s.has_graph ? "未生成图谱" : sum?.total ? `已掌握 ${sum.mastered ?? 0}/${sum.total}` : "还没有进度"}
                        </span>
                      </button>
                    </li>
                  );
                })}
                {g.skills.length === 0 && (
                  <li className="rounded-lg border border-dashed border-hairline px-2.5 py-3 text-center text-[11px] text-muted">
                    拖动技能到这里
                  </li>
                )}
              </ul>
            </div>
          );
        })}
      </div>
    </div>
  );
}
