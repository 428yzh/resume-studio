import { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import ConfirmDialog from "@web/components/ConfirmDialog";

/**
 * 游客点了需要账号的功能时，弹出登录提示（不直接跳转，避免「一进来就登录」）。
 * 用法：页面里 `const { promptLogin, loginDialog } = useLoginPrompt();`，
 * 功能入口前 `if (!user) return promptLogin();`，并在页面里渲染 `{loginDialog}`。
 */
export function useLoginPrompt() {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();

  const promptLogin = () => setOpen(true);

  const loginDialog = (
    <ConfirmDialog
      open={open}
      title="登录后使用"
      message="当前展示的是示例数据。登录或注册后即可创建自己的简历、分析 JD、管理技能库并使用 AI 功能，数据会保存在你的账号下。"
      confirmLabel="去登录 / 注册"
      cancelLabel="继续浏览"
      danger={false}
      onConfirm={() => {
        setOpen(false);
        navigate("/login", { state: { from: location.pathname + location.search } });
      }}
      onCancel={() => setOpen(false)}
    />
  );

  return { promptLogin, loginDialog };
}
