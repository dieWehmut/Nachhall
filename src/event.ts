export const eventDefinition = {
  name: 'aistudio.updated',
  description:
    'Emitted when an AI Studio account batch is stored; carries identifiers and counts only, never chat text.',
  delivery: ['webhook'],
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['account'],
    properties: {
      account: { type: 'string' },
    },
  },
  payloadSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['account', 'batch_id', 'changes', 'conversations'],
    properties: {
      account: { type: 'string' },
      batch_id: { type: 'string' },
      changes: { type: 'integer' },
      conversations: { type: 'integer' },
    },
  },
} as const

export function makeEvent(
  id: string,
  time: number,
  account: string,
  changes: number,
  conversations: number,
) {
  return {
    eventId: id,
    name: 'aistudio.updated' as const,
    timestamp: new Date(time).toISOString(),
    cursor: null,
    data: {
      account,
      batch_id: id,
      changes,
      conversations,
    },
  }
}
