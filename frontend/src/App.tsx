import { lazy } from "react";
import { Routes, Route, Navigate, Link } from "react-router-dom";
import ProtectedLayout from "@web/components/ProtectedLayout";
import Login from "@web/pages/Login";
import ForgotPassword from "@web/pages/ForgotPassword";
import ResetPassword from "@web/pages/ResetPassword";
import VerifyEmail from "@web/pages/VerifyEmail";

// 路由级懒加载：首屏只拉 Layout + 当前页，PDF/docx 这些重依赖跟着页面走
const ResumeEditor = lazy(() => import("@web/pages/ResumeEditor"));
const ResumeList = lazy(() => import("@web/pages/ResumeList"));
const JDAnalysis = lazy(() => import("@web/pages/JDAnalysis"));
const SkillLibrary = lazy(() => import("@web/pages/SkillLibrary"));
const SkillWorkbench = lazy(() => import("@web/pages/SkillWorkbench"));
const TruthLibrary = lazy(() => import("@web/pages/TruthLibrary"));
const TruthQuestion = lazy(() => import("@web/pages/TruthQuestion"));
const TruthRefresh = lazy(() => import("@web/pages/TruthRefresh"));
const QuizSession = lazy(() => import("@web/pages/QuizSession"));
const QuizRecords = lazy(() => import("@web/pages/QuizRecords"));
const QuizRecordDetail = lazy(() => import("@web/pages/QuizRecordDetail"));
const FeynmanRoomList = lazy(() => import("@web/pages/FeynmanRoomList"));
const FeynmanRoom = lazy(() => import("@web/pages/FeynmanRoom"));
const StudyLog = lazy(() => import("@web/pages/StudyLog"));
const Favorites = lazy(() => import("@web/pages/Favorites"));
const Admin = lazy(() => import("@web/pages/Admin"));

/** 未知路径兜底：以前不匹配时 Outlet 为空，只剩导航栏 + 空白内容区 */
function NotFound() {
  return (
    <div className="text-center py-20 animate-fade-in">
      <p className="text-2xl font-bold text-ink mb-2">页面不存在</p>
      <p className="text-sm text-slate mb-6">地址可能输错了，或者这个页面已经下线。</p>
      <Link
        to="/resumes"
        className="inline-block bg-blue text-white rounded-full px-5 py-2 text-sm font-semibold hover:bg-blue/90 transition-colors"
      >
        返回简历列表
      </Link>
    </div>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/verify-email" element={<VerifyEmail />} />
      <Route element={<ProtectedLayout />}>
        <Route path="/" element={<Navigate to="/resumes" replace />} />
        <Route path="/resumes" element={<ResumeList />} />
        <Route path="/resumes/:id" element={<ResumeEditor />} />
        <Route path="/jd" element={<JDAnalysis />} />
        <Route path="/skills" element={<SkillLibrary />} />
        <Route path="/skills/:id" element={<SkillWorkbench />} />
        <Route path="/quiz" element={<TruthLibrary />} />
        <Route path="/quiz/questions/:id" element={<TruthQuestion />} />
        <Route path="/quiz/refresh" element={<TruthRefresh />} />
        <Route path="/quiz/session/:id" element={<QuizSession />} />
        <Route path="/quiz/records" element={<QuizRecords />} />
        <Route path="/quiz/records/:id" element={<QuizRecordDetail />} />
        <Route path="/feynman" element={<FeynmanRoomList />} />
        <Route path="/feynman/new" element={<FeynmanRoomList />} />
        <Route path="/feynman/:id" element={<FeynmanRoom />} />
        <Route path="/study" element={<StudyLog />} />
        <Route path="/favorites" element={<Favorites />} />
        <Route path="/admin" element={<Admin />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
