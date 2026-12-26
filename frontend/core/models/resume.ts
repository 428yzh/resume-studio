import type { Sections } from "./section";

export interface Resume {
  id: number;
  title: string;
  template_id: number;
  sections: Sections;
  target_company: string;
  target_position: string;
  /** NULL = 基础版本；有值 = 岗位版本，指向基础版本 */
  parent_resume_id?: number | null;
  /** 岗位版本关联的 JD，可空 */
  jd_analysis_id?: number | null;
  /** 基础版本的岗位版本数量（列表接口返回） */
  variant_count?: number;
  created_at: string;
  updated_at: string;
}

export interface ResumeCreate {
  title?: string;
  template_id?: number;
  sections?: Sections;
  target_company?: string;
  target_position?: string;
}

export interface ResumeUpdate {
  title?: string;
  template_id?: number;
  sections?: Sections;
  target_company?: string;
  target_position?: string;
}

export interface ResumeVariantCreate {
  jd_analysis_id?: number | null;
  title?: string;
  target_company?: string;
  target_position?: string;
}
