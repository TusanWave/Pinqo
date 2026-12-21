// Stable API identifiers. Localized labels remain available for existing clients.
const routes = {
  项目进度: ['progress', 'Project progress'],
  项目海报: ['poster', 'Project poster'],
  静默: ['silent', 'Silent'],
  工单查询: ['status', 'Ticket status'],
  人工排队: ['pending', 'Waiting for an agent'],
  转人工: ['handoff', 'Human handoff'],
  本地指令: ['command', 'Local command'],
  知识库: ['faq', 'FAQ'],
  订单查询: ['order', 'Order lookup'],
  隐私拦截: ['privacy', 'Privacy filter'],
  本地模式: ['local', 'Local only'],
  额度拦截: ['budget', 'Budget reached'],
  模型不可用: ['unavailable', 'Model unavailable'],
  模型回复: ['model', 'Model reply'],
  模拟模型: ['simulation', 'Simulated model'],
  内部错误: ['error', 'Internal error'],
  处理中: ['processing', 'Processing'],
}
const replies = {
  '客服还未答复。': 'An agent has not replied yet.',
  '当前没有工单。': 'No recent tickets.',
  '已在排队，请等待人工答复。':
    'You already have an open ticket. Send /status to check for a reply.',
  '已提交问题，请输入 /进度 查询答复。':
    'Your request was queued. Send /status to check for an answer.',
  '未能查询本人订单，请转人工。':
    'Order unavailable. Send /human for assistance.',
  '请用「查订单 编号」查询本人订单，或转人工。':
    'Use /order followed by your order ID, or type /human.',
  '请移除敏感信息，或联系人工客服。':
    'Please remove sensitive details or contact support.',
  '可以输入 /菜单 或 转人工。':
    'Send /help for options or /human for assistance.',
  '今日 AI 任务已用完，可使用 /菜单 或 转人工。':
    'Daily AI limit reached. Try /help or /human.',
  '暂时无法生成回答，请使用 /菜单 或 转人工。':
    'Generation unavailable. Try /help or /human.',
  '已收到你的提问。这是本地模拟回复，你也可以输入「转人工 问题描述」。':
    'Simulated reply. Try /human followed by a support request.',
  '示例订单 A100 已发货，预计明天送达。':
    'Sample order A100 has shipped and is expected tomorrow.',
  '请稍后重试。': 'Please try again later.',
}
function english(m) {
  return m.locale ? m.locale === 'en' : !/[\u3400-\u9fff]/.test(m.text)
}
function present(m, r) {
  const [code, label] = routes[r.route]
  return {
    ...r,
    code,
    route: english(m) ? label : r.route,
    reply:
      english(m) && Object.hasOwn(replies, r.reply)
        ? replies[r.reply]
        : r.reply,
  }
}
module.exports = { routes, present, english }
