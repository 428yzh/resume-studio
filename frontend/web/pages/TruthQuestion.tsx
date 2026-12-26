import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "@core/api/client";
import type { TruthQuestion as TruthQuestionItem, TruthQuestionDetail } from "@core/models/truth";
import MarkdownContent from "@web/components/MarkdownContent";
import LoadingDots from "@web/components/LoadingDots";
import { BookmarkSimple, CheckCircle, Eye } from "@phosphor-icons/react";

const DIFFICULTY_LABEL: Record<string, string> = { easy: "入门", medium: "进阶", hard: "困难" };

/** 单题阅读：题目 + 标准答案（默认遮住）；只留原题链接。 */
export default function TruthQuestion() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState<TruthQuestionDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    setRevealed(false);
  }, [id]);

  useEffect(() => {
    const questionId = Number(id);
    if (!Number.isInteger(questionId) || questionId <= 0) {
      setError("题目不存在");
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    setData(null);
    api.get<TruthQuestionDetail>(`/api/truth/questions/${questionId}`)
      .then((detail) => {
        setData(detail);
        window.scrollTo(0, 0);
      })
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false));
  }, [id]);

  if (loading) {
    return <div className="flex justify-center py-24"><LoadingDots /></div>;
  }

  if (error || !data) {
    return (
      <div className="mx-auto max-w-[680px] py-16 text-center">
        <p className="text-[14px] font-semibold text-ink">{error || "题目不存在"}</p>
        <Link to="/quiz" className="mt-4 inline-block text-[12.5px] text-blue hover:underline">← 返回题库</Link>
      </div>
    );
  }

  const q = data.question;
  const index = data.siblings.findIndex((s) => s.id === q.id);
  const prev = index > 0 ? data.siblings[index - 1] : null;
  const next = index >= 0 && index < data.siblings.length - 1 ? data.siblings[index + 1] : null;
  const difficulty = q.difficulty || "medium";

  const toggleState = async (patch: { favorite?: boolean; familiar?: boolean }) => {
    const updated = await api.put<TruthQuestionItem>(
      `/api/truth/questions/${q.id}/state`, patch
    );
    setData((prevData) => prevData ? {
      ...prevData,
      question: updated,
      siblings: prevData.siblings.map((s) => s.id === updated.id
        ? { ...s, favorite: updated.favorite, familiar: updated.familiar }
        : s),
    } : prevData);
  };

  return (
    <div className="mx-auto max-w-[680px] pb-10">
      <Link to="/quiz" className="mb-6 inline-flex items-center gap-1 text-[12px] text-muted hover:text-ink">
        ← 返回题库
      </Link>

      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-full bg-blue-light px-2 py-0.5 text-[11px] font-medium text-blue">
          {DIFFICULTY_LABEL[difficulty] || "进阶"}
        </span>
        <span className="text-[11px] text-muted">
          {index >= 0 && `第 ${index + 1} 题 / ${data.siblings.length}`}
        </span>
      </div>

      <h1 className="mb-2.5 mt-3 text-[25px] font-bold leading-[1.42] text-ink">{q.question}</h1>
      <div className="mb-5 flex items-center gap-2">
        <button
          onClick={() => void toggleState({ familiar: !q.familiar })}
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] transition-colors ${
            q.familiar
              ? "border-green/30 bg-green/10 text-green"
              : "border-hairline text-slate hover:bg-surface hover:text-ink"
          }`}
        >
          <CheckCircle size={13} weight={q.familiar ? "fill" : "regular"} />
          {q.familiar ? "已熟悉" : "标记已熟悉"}
        </button>
        <button
          onClick={() => void toggleState({ favorite: !q.favorite })}
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] transition-colors ${
            q.favorite
              ? "border-blue/30 bg-blue-light text-blue"
              : "border-hairline text-slate hover:bg-surface hover:text-ink"
          }`}
        >
          <BookmarkSimple size={13} weight={q.favorite ? "fill" : "regular"} />
          {q.favorite ? "已收藏" : "收藏"}
        </button>
      </div>

      {q.answer_ai ? (
        <section className="mb-6">
          {revealed ? (
            <div className="rounded-md border border-hairline px-4 py-3.5">
              <MarkdownContent content={q.answer_ai} />
            </div>
          ) : (
            <button
              onClick={() => setRevealed(true)}
              className="flex w-full items-center justify-center gap-2 rounded-md border border-dashed border-hairline bg-surface/40 px-4 py-12 text-[13px] text-slate transition-colors hover:border-blue/40 hover:text-blue"
            >
              <Eye size={16} />
              显示标准答案
            </button>
          )}
        </section>
      ) : (
        <section className="mb-6 rounded-md bg-surface px-4 py-3.5 text-[13px] leading-6 text-muted">
          标准答案生成中，稍后再来看。
        </section>
      )}

      <div className="my-7 flex items-center justify-end">
        <a
          href={q.question_url || q.post_url}
          target="_blank"
          rel="noreferrer"
          className="rounded-md bg-surface px-2.5 py-1.5 text-[12px] text-charcoal hover:bg-[#efefed]"
        >
          查看原题 ↗
        </a>
      </div>

      <div className="mt-8 flex items-center justify-between border-t border-hairline pt-4 text-[11px] text-muted">
        <button
          disabled={!prev}
          onClick={() => prev && navigate(`/quiz/questions/${prev.id}`)}
          className="rounded-md px-2 py-1 hover:bg-[#efefed] hover:text-ink disabled:cursor-default disabled:opacity-40"
        >
          ← 上一题
        </button>
        <span>{index + 1} / {data.siblings.length}</span>
        <button
          disabled={!next}
          onClick={() => next && navigate(`/quiz/questions/${next.id}`)}
          className="rounded-md px-2 py-1 hover:bg-[#efefed] hover:text-ink disabled:cursor-default disabled:opacity-40"
        >
          下一题 →
        </button>
      </div>
    </div>
  );
}
