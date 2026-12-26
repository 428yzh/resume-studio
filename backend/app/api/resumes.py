import json
from io import BytesIO
from fastapi import APIRouter, Depends, HTTPException, UploadFile, File
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from pypdf import PdfReader

from app.auth import get_current_user, owned_or_404
from app.database.connection import get_db
from app.models.jd_analysis import JDAnalysis
from app.models.resume import Resume
from app.models.user import User
from app.schemas.resume import ResumeCreate, ResumeUpdate, ResumeResponse, ResumeVariantCreate
from app.services import quota
from app.services.ai_service import parse_resume_from_text

router = APIRouter(prefix="/api/resumes", tags=["resumes"])


def _resume_to_response(r: Resume, variant_count: int = 0) -> dict:
    return {
        "id": r.id,
        "title": r.title,
        "template_id": r.template_id,
        "sections": json.loads(r.sections) if isinstance(r.sections, str) else r.sections,
        "target_company": r.target_company,
        "target_position": r.target_position,
        "parent_resume_id": r.parent_resume_id,
        "jd_analysis_id": r.jd_analysis_id,
        "variant_count": variant_count,
        "created_at": r.created_at,
        "updated_at": r.updated_at,
    }


async def _count_variants(db: AsyncSession, resume: Resume) -> int:
    if resume.parent_resume_id is not None:
        return 0
    return (await db.execute(
        select(func.count()).select_from(Resume).where(
            Resume.parent_resume_id == resume.id,
            Resume.user_id == resume.user_id,
        )
    )).scalar() or 0


@router.post("", response_model=ResumeResponse, status_code=201)
async def create_resume(
    data: ResumeCreate, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    await quota.enforce(db, user, "resume")
    resume = Resume(
        user_id=user.id,
        title=data.title,
        template_id=data.template_id,
        sections=json.dumps(data.sections, ensure_ascii=False),
        target_company=data.target_company,
        target_position=data.target_position,
    )
    db.add(resume)
    await db.commit()
    await db.refresh(resume)
    return _resume_to_response(resume)


@router.post("/import-pdf", response_model=ResumeResponse, status_code=201)
async def import_resume_from_pdf(
    file: UploadFile = File(...), db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """上传 PDF 简历并自动解析为结构化数据"""
    await quota.enforce(db, user, "resume")
    if not file.filename or not file.filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="仅支持 PDF 文件")

    try:
        contents = await file.read()
        reader = PdfReader(BytesIO(contents))
        text = "\n".join(page.extract_text() or "" for page in reader.pages).strip()
    except Exception:
        raise HTTPException(status_code=400, detail="无法读取 PDF 文件，请确保文件未损坏")

    if not text:
        raise HTTPException(status_code=400, detail="无法从 PDF 中提取文本，暂不支持图片扫描件")

    # AI 解析
    parsed = await parse_resume_from_text(text)
    sections = parsed.get("sections", {})
    title = parsed.get("title", file.filename.replace(".pdf", ""))
    target_position = parsed.get("target_position", "")
    target_company = parsed.get("target_company", "")

    # Clean section arrays — ensure each item has an id
    for key in ["experience", "education", "skills", "projects", "certifications", "languages"]:
        items = sections.get(key, [])
        if isinstance(items, list):
            for i, item in enumerate(items):
                if isinstance(item, dict) and "id" not in item:
                    item["id"] = f"imported_{i + 1}"

    resume = Resume(
        user_id=user.id,
        title=title or "导入的简历",
        template_id=1,
        sections=json.dumps(sections, ensure_ascii=False),
        target_company=target_company,
        target_position=target_position,
    )
    db.add(resume)
    await db.commit()
    await db.refresh(resume)
    return _resume_to_response(resume)


@router.get("", response_model=list[ResumeResponse])
async def list_resumes(
    parent_id: int | None = None,
    db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user),
):
    """默认只列基础版本；?parent_id= 列某个基础版本下的岗位版本。"""
    if parent_id is not None:
        parent = await owned_or_404(db, Resume, parent_id, user.id, "简历不存在")
        if parent.parent_resume_id is not None:
            raise HTTPException(status_code=400, detail="只能查询基础版本的岗位版本")
        rows = (await db.execute(
            select(Resume).where(
                Resume.user_id == user.id, Resume.parent_resume_id == parent_id,
            ).order_by(Resume.updated_at.desc())
        )).scalars().all()
        return [_resume_to_response(r) for r in rows]

    rows = (await db.execute(
        select(Resume).where(
            Resume.user_id == user.id, Resume.parent_resume_id.is_(None),
        ).order_by(Resume.updated_at.desc())
    )).scalars().all()
    counts = dict((await db.execute(
        select(Resume.parent_resume_id, func.count()).where(
            Resume.user_id == user.id, Resume.parent_resume_id.is_not(None),
        ).group_by(Resume.parent_resume_id)
    )).all())
    return [_resume_to_response(r, counts.get(r.id, 0)) for r in rows]


@router.get("/{resume_id}", response_model=ResumeResponse)
async def get_resume(
    resume_id: int, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    resume = await owned_or_404(db, Resume, resume_id, user.id, "简历不存在")
    return _resume_to_response(resume, await _count_variants(db, resume))


@router.post("/{resume_id}/variants", response_model=ResumeResponse, status_code=201)
async def create_resume_variant(
    resume_id: int, data: ResumeVariantCreate, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """从基础版本复制一份岗位版本；JD 只负责带出公司/职位，内容仍是快照。"""
    await quota.enforce(db, user, "resume_variant")
    base = await owned_or_404(db, Resume, resume_id, user.id, "简历不存在")
    if base.parent_resume_id is not None:
        raise HTTPException(status_code=400, detail="只能从基础版本创建岗位版本")

    jd = None
    if data.jd_analysis_id is not None:
        jd = await owned_or_404(db, JDAnalysis, data.jd_analysis_id, user.id, "JD 分析不存在")

    position = (data.target_position or (jd.position if jd else "") or "").strip()
    company = (data.target_company or (jd.company if jd else "") or "").strip()
    if not position:
        raise HTTPException(status_code=422, detail="请选择 JD 或填写目标岗位")

    # 版本名优先用公司名（用户按公司区分投递版本），没公司才退回岗位名
    title = (data.title or "").strip() or f"{base.title} - {company or position}"
    variant = Resume(
        user_id=user.id,
        parent_resume_id=base.id,
        jd_analysis_id=jd.id if jd else None,
        title=title[:200],
        template_id=base.template_id,
        sections=base.sections,
        target_company=company,
        target_position=position,
    )
    db.add(variant)
    await db.commit()
    await db.refresh(variant)
    return _resume_to_response(variant)


@router.put("/{resume_id}", response_model=ResumeResponse)
async def update_resume(
    resume_id: int, data: ResumeUpdate, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    resume = await owned_or_404(db, Resume, resume_id, user.id, "简历不存在")

    update_data = data.model_dump(exclude_unset=True)
    if "sections" in update_data:
        update_data["sections"] = json.dumps(update_data["sections"], ensure_ascii=False)

    for key, value in update_data.items():
        setattr(resume, key, value)

    await db.commit()
    await db.refresh(resume)
    return _resume_to_response(resume, await _count_variants(db, resume))


@router.delete("/{resume_id}", status_code=204)
async def delete_resume(
    resume_id: int, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    resume = await owned_or_404(db, Resume, resume_id, user.id, "简历不存在")
    if resume.parent_resume_id is None:
        # 基础版本删除时连带删岗位版本（只允许一层，不用递归）
        await db.execute(delete(Resume).where(
            Resume.parent_resume_id == resume.id, Resume.user_id == user.id,
        ))
    await db.delete(resume)
    await db.commit()
