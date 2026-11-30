/**
 * English copy for the unified generation status/recovery card and blockers.
 * Chinese is the key; feature-i18n.js merges this slice into i18n.js.
 * @type {Record<string, string>}
 */
export const GENERATION_STATUS_I18N = {
  "{n} 秒后自动重试": "Auto-retrying in {n}s",
  "正在重试…": "Retrying…",
  查看技术详情: "View technical details",
  切换模型: "Switch model",
  停止等待: "Stop waiting",
  用新模型继续: "Continue with new model",
  "模型单轮输出达到长度上限，任务已自动暂停。":
    "The model reached its single-turn output limit and the task paused automatically.",
  当前模型上下文窗口过小: "Current model context window is too small",
  "当前模型的上下文窗口不足以容纳完整演示文稿生成，请切换到至少 64k 上下文窗口的模型后再继续。":
    "This model's context window is too small for full presentation generation. Switch to a model with at least a 64k context window before continuing.",
  "请在下方切换到上下文窗口不小于 64k 的模型（推荐 128k 及以上）后再继续。":
    "Switch below to a model with at least a 64k context window (128k or larger recommended) before continuing.",
  页面规划尚未完成: "Page plan is not complete yet",
  页面规划需要补全: "Page plan needs completion",
  整稿结构检查尚未通过: "Deck structure check has not passed yet",
  必需参考资料尚未读完: "Required reference materials have not been fully read",
  页面截图或排版检查尚未通过: "Page screenshots or layout checks have not passed yet",
  连接已断开: "Disconnected",
  无法连接到本地服务: "Can't reach the local service",
  "当前文稿内容已保存在本地；已连续重试多次仍未恢复，自动重连已停止。":
    "Your deck is saved locally; automatic reconnect stopped after repeated failures.",
  "已连续重试多次仍无法连接到本地服务，自动重连已停止；已落盘的页面与进度仍受保护。":
    "Automatic reconnect stopped after repeated failures to reach the local service; saved pages and progress stay protected.",
  "请确认本地服务（如 dsh web）仍在运行，恢复后点击「重新连接」即可同步最新状态。":
    "Check that the local service (such as dsh web) is running, then click Reconnect to sync the latest state.",
  重新连接: "Reconnect",
  "连续多次重连失败，已停止自动重连；本地文稿未受影响，请确认服务已启动后点击重新连接。":
    "Automatic reconnect stopped after repeated failures; your local deck is safe — start the service and click Reconnect.",
  "本地服务已断开，请先重新连接": "Local service disconnected — reconnect first",
  "本地服务已断开，草稿与批注选择已保留；请点击「重新连接」后再发送。":
    "Local service disconnected. Your draft and selected comments are preserved — click Reconnect before sending.",
  "正在重新连接本地服务，草稿与批注选择已保留；连接恢复后再发送。":
    "Reconnecting to the local service. Your draft and selected comments are preserved — send again once the connection is back.",
  "正在重新连接本地服务…": "Reconnecting to the local service…",
  "AI 修改未能安全收尾，已在重新连接后释放保护":
    "The AI edit could not finish cleanly; protection was released after reconnecting",
};
