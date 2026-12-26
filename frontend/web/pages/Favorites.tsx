import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { BookmarkSimple } from "@phosphor-icons/react";
import { api } from "@core/api/client";
import { useAnnotationStore } from "@core/stores/annotationStore";
import LoadingDots from "@web/components/LoadingDots";

interface FavoriteItem {
  skill_id: number;
  skill_name: string;
  unit_key: string;
  id: string;
  title: string;
  question: string;
  answer: string;
  created_at: number;
}

/** 问一问收藏：跨技能汇总收藏过的便签主题，点一下直接进对应单元的问一问页 */
export default function Favorites() {
  const navigate = useNavigate();
  const [items, setItems] = useState<FavoriteItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState<string | null>(null);
  const hydrate = useAnnotationStore((s) => s.hydrate);
  const toggleFavorite = useAnnotationStore((s) => s.toggleFavorite);

  useEffect(() => {
    let alive = true;
    api.get<FavoriteItem[]>("/api/skills/favorites/annotations")
      .then((data) => { if (alive) setItems(Array.isArray(data) ? data : []); })
      .catch(() => { if (alive) setError("加载收藏失败，请稍后重试"); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, []);

  const unfavorite = async (item: FavoriteItem) => {
    const uk = `${item.skill_id}__${item.unit_key}`;
    const key = `${uk}::${item.id}`;
    setRemoving(key);
    try {
      await hydrate(item.skill_id, item.unit_key);
      const has = (useAnnotationStore.getState().notes[uk] ?? []).some((n) => n.id === item.id);
      if (!has) {
        setError("取消收藏失败：没找到这条便签，可能已被删除");
        return;
      }
      toggleFavorite(item.skill_id, item.unit_key, item.id);
      setItems((list) => list.filter((x) => !(x.skill_id === item.skill_id && x.unit_key === item.unit_key && x.id === item.id)));
    } finally {
      setRemoving(null);
    }
  };

  return (
    <div className="page-shell">
      <div className="flex flex-wrap items-start justify-between gap-4 animate-fade-in">
        <div className="min-w-0">
          <div className="text-[12px] text-muted">学习区 / 问一问收藏</div>
          <h1 className="mt-1.5 text-[26px] font-semibold leading-[1.15] tracking-[-.01em] text-ink">问一问收藏</h1>
          <div className="mt-[7px] text-[13px] text-muted">
            {items.length} 条收藏 · 点开直达该主题的问一问，返回回到对应讲解单元
          </div>
        </div>
      </div>

      {loading ? (
        <div className="py-16 text-center"><LoadingDots /></div>
      ) : error && !items.length ? (
        <p className="mt-8 rounded-xl border border-hairline bg-surface px-5 py-6 text-center text-[13px] text-slate">{error}</p>
      ) : items.length === 0 ? (
        <div className="mt-8 rounded-xl border border-hairline bg-surface px-6 py-10 text-center">
          <p className="text-[15px] font-semibold text-ink">还没有收藏的问一问</p>
          <p className="mx-auto mt-2 max-w-[420px] text-[13px] leading-[1.65] text-slate">
            在单元学习面板右侧的便签上，或点进便签讲解页后点标题旁的收藏按钮，就能把它收进这里，随时快速回到这个主题。
          </p>
          <Link to="/skills" className="mt-4 inline-block rounded-full bg-blue px-5 py-2 text-sm font-semibold text-white hover:bg-blue/90">
            去技能库
          </Link>
        </div>
      ) : (
        <ul className="mt-5 space-y-3">
          {items.map((item) => {
            const key = `${item.skill_id}__${item.unit_key}::${item.id}`;
            const answer = (item.answer || "").replace(/[#*`>]/g, "").trim();
            return (
              <li key={key}>
                <div className="rounded-xl border border-hairline bg-canvas p-4 transition-colors hover:border-blue/40">
                  <div className="flex items-start gap-3">
                    <button
                      type="button"
                      onClick={() => navigate(`/skills/${item.skill_id}?unit=${encodeURIComponent(item.unit_key)}&note=${encodeURIComponent(item.id)}`)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-center gap-2">
                        <span className="truncate text-[15px] font-semibold text-ink">{item.title || "未命名"}</span>
                        <span className="shrink-0 rounded-full bg-surface px-2 py-0.5 text-[10.5px] text-slate">{item.skill_name}</span>
                      </div>
                      {item.question && (
                        <p className="mt-1.5 line-clamp-2 text-[12.5px] leading-relaxed text-charcoal">
                          <span className="mr-1 text-muted">问：</span>{item.question}
                        </p>
                      )}
                      {answer && (
                        <p className="mt-1 line-clamp-2 text-[12px] leading-relaxed text-slate">{answer}</p>
                      )}
                      <span className="mt-2 inline-block text-[11.5px] font-medium text-blue">进入问一问 →</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void unfavorite(item)}
                      disabled={removing === key}
                      title="取消收藏"
                      aria-label={`取消收藏：${item.title || "未命名"}`}
                      className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-blue-light text-blue transition-colors hover:bg-blue hover:text-white disabled:opacity-50"
                    >
                      <BookmarkSimple size={15} weight="fill" />
                    </button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
