const context = new (require('node:async_hooks').AsyncLocalStorage)()
const defaults = { minutes: 2, cfGemma: true, cfQwen: true, cfGpt: true }
module.exports = {
  context,
  defaults,
  get: () => context.getStore()?.settings || defaults,
}
