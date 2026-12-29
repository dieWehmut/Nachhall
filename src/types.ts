export type Turn = { role: 'user' | 'model'; text: string }
export type Snapshot = {
  source: 'aistudio'
  account: string
  chatId: string
  title: string
  url: string
  turns: Turn[]
}
export type Change = { index: number; op: 'add' | 'edit' | 'remove'; turn?: Turn }
export type Delivery = { id: string; url: string; secret: string; previous?: string }
export type Transport = (
  url: string,
  body: Buffer,
  headers: Record<string, string>,
) => Promise<{ status: number; body: string }>
