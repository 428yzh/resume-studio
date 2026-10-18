import { lazy } from "react";
import { Routes, Route, Navigate } from "react-router-dom";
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
const QuizList = lazy(() => import("@web/pages/QuizList"));
const QuizSession = lazy(() => import("@web/pages/QuizSession"));
const QuizExam = lazy(() => import("@web/pages/QuizExam"));
const QuizRecords = lazy(() => import("@web/pages/QuizRecords"));
const QuizRecordDetail = lazy(() => import("@web/pages/QuizRecordDetail"));
const MockInterviewList = lazy(() => import("@web/pages/MockInterviewList"));
const MockInterview = lazy(() => import("@web/pages/MockInterview"));
const FeynmanRoomList = lazy(() => import("@web/pages/FeynmanRoomList"));
const FeynmanRoom = lazy(() => import("@web/pages/FeynmanRoom"));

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
        <Route path="/mock-interview" element={<MockInterviewList />} />
        <Route path="/mock-interview/:id" element={<MockInterview />} />
        <Route path="/quiz" element={<QuizList />} />
        <Route path="/quiz/session/:id" element={<QuizSession />} />
        <Route path="/quiz/exam/:id" element={<QuizExam />} />
        <Route path="/quiz/records" element={<QuizRecords />} />
        <Route path="/quiz/records/:id" element={<QuizRecordDetail />} />
        <Route path="/feynman" element={<FeynmanRoomList />} />
        <Route path="/feynman/new" element={<FeynmanRoomList />} />
        <Route path="/feynman/:id" element={<FeynmanRoom />} />
      </Route>
    </Routes>
  );
}
