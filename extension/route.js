export function parseSavedURL(value) {
  let u
  try {
    u = new URL(value)
    if (
      u.protocol !== 'https:' ||
      u.hostname !== 'aistudio.google.com' ||
      u.port ||
      u.username ||
      u.password
    )
      throw 0
    const m = u.pathname.match(/^\/(?:app\/)?(?:u\/\d+\/)?prompts\/([A-Za-z0-9_-]{1,128})$/)
    if (!m || m[1] === 'new' || m[1] === 'new_chat') throw 0
    return { chatId: m[1], url: u.origin + u.pathname }
  } catch {
    throw new Error('需要已保存的对话')
  }
}
