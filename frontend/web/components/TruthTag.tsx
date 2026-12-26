/** 题库的小标签：绿 = 面试鸭节选，黄 = AI 生成内容，灰 = 技术标签 */

export function ProvenanceTag({ original }: { original: boolean }) {
  return (
    <span
      className={`inline-flex items-center rounded px-1.5 text-[11px] font-medium leading-[18px] ${
        original ? "bg-green-light text-green" : "bg-amber-light text-amber"
      }`}
    >
      {original ? "面试鸭节选" : "AI 总结与要点"}
    </span>
  );
}

export function TechTag({ name }: { name: string }) {
  return (
    <span className="rounded bg-[#efefed] px-1.5 text-[11px] leading-[17px] text-slate">{name}</span>
  );
}

export function RoundTag({ name }: { name: string }) {
  return (
    <span className="rounded border border-hairline px-1.5 text-[11px] leading-[18px] text-charcoal">
      {name}
    </span>
  );
}
