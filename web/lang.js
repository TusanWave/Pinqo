const lang =
  localStorage.getItem('language') ||
  (navigator.language.startsWith('zh') ? 'zh' : 'en')
const translations = {
  项目进度: 'Projects',
  项目海报: 'Poster',
  账号管理: 'Accounts',
  更新账号: 'Account settings',
  发布消息: 'Publish message',
  'Pinqo · 消息工作台': 'Pinqo · Message console',
  连接中: 'Connecting',
  刷新: 'Refresh',
  消息调试: 'Playground',
  人工工单: 'Inbox',
  用量与规则: 'Usage & limits',
  选择渠道: 'Channel',
  网购平台: 'Storefront',
  在线客服: 'Support',
  'QQ 机器人': 'QQ Bot',
  社交账号: 'Social',
  '通用 Webhook': 'Webhook',
  '本地会话 · demo': 'Local session · demo',
  消息: 'Message',
  输入要测试的消息: 'Type a message',
  '发送 ↑': 'Send ↑',
  模拟首条线路故障: 'Simulate a provider failure',
  未提及机器人: 'No mention',
  本条消息的处理过程: 'Message trace',
  '调整每日上限 ↗': 'Edit daily limits ↗',
  '提交后，渠道服务可通过工单接口取回答复。此操作不会主动向外发送消息。':
    'Replies are available through the ticket API or /status. Saving a reply does not push it to the customer.',
  所有渠道共用预算: 'Shared daily budget',
  '每日 UTC 00:00 重置。重试也占请求次数，设为 0 可停用。':
    'Resets at midnight UTC. Retries count. Set either limit to zero to disable inference.',
  '每日 AI 任务': 'AI tasks per day',
  每日模型请求: 'Requests per day',
  '未被提及时接话概率 (%)': 'Reply without a mention (%)',
  保存规则: 'Save limits',
  最近处理记录: 'Recent events',
  管理台登录: 'Sign in',
  管理令牌: 'Admin or agent token',
  登录: 'Continue',
  今日消息: 'Messages today',
  无模型请求: 'No model call',
  'AI 任务': 'AI tasks',
  模型请求: 'Model requests',
  在线配置: 'Live',
  '离线模拟 · ¥0': 'Offline demo',
  '当前没有等待处理的工单。': 'No pending tickets.',
  输入人工答复: 'Write a reply',
  提交: 'Save',
  '还没有消息记录。': 'No events yet.',
  令牌无效: 'Invalid token',
  '已保存，下一条消息生效。': 'Limits saved.',
  '答复已保存，可由渠道服务取回。': 'Reply saved for retrieval.',
  '请求失败，请检查服务状态或刷新后重试。':
    'Request failed. Check the service and refresh.',
  接收: 'Received via',
  路由: 'Route',
  等待测试消息: 'Waiting for a message',
  '0 次，未请求外部服务': '0 · No model call',
  等待路由结果: 'Waiting for a route',
  '选择下方示例或输入消息，查看系统如何处理。':
    'Choose an example or send a message to inspect the route.',
  '本条消息保持静默。': 'No reply sent.',
  '查订单 A100': '/order A100',
  退换货: 'Returns',
  运费: 'Shipping',
  营业时间: 'Hours',
  '转人工 我想修改收货地址': '/human I need to change my shipping address',
  '/菜单': '/help',
  你好: 'Hello',
  今天怎么样: 'How is it going?',
  转人工: 'Human handoff',
  帮助: '/help',
  测试消息: 'Test message',
  静默: 'Silent',
  工单查询: 'Ticket status',
  人工排队: 'Waiting for an agent',
  本地指令: 'Local command',
  知识库: 'FAQ',
  订单查询: 'Order lookup',
  隐私拦截: 'Privacy filter',
  本地模式: 'Local only',
  额度拦截: 'Budget reached',
  模型不可用: 'Model unavailable',
  模型回复: 'Model reply',
  模拟模型: 'Simulated model',
  内部错误: 'Internal error',
  操作记录: 'Operator activity',
  暂无操作: 'No recent changes.',
  更新配额: 'Limits updated',
  答复工单: 'Ticket answered',
  退出: 'Sign out',
  '/进度': '/status',
}
function tr(text) {
  return lang === 'en' && Object.hasOwn(translations, text)
    ? translations[text]
    : text
}
document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN'
const walker = document.createTreeWalker(
  document.documentElement,
  NodeFilter.SHOW_TEXT,
)
while (walker.nextNode()) {
  const node = walker.currentNode,
    k = node.data.trim()
  if (k && Object.hasOwn(translations, k))
    node.data = node.data.replace(k, tr(k))
}
for (const attr of ['aria-label', 'placeholder']) {
  for (const node of document.querySelectorAll('[' + attr + ']'))
    node.setAttribute(attr, tr(node.getAttribute(attr)))
}
const language = document.getElementById('language')
language.textContent = lang === 'en' ? '中文' : 'English'
language.onclick = () => {
  localStorage.setItem('language', lang === 'en' ? 'zh' : 'en')
  location.reload()
}
document.getElementById('logout').onclick = () => location.reload()
