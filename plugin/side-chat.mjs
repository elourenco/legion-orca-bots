import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

// Orca's public chat APIs omit prompt provenance. Read only the indexed
// metadata for the host-verified session and fail closed on unknown schemas.
const prompt = `
  SELECT p.item_id AS itemId,
    a.admitted_personal = 1 AND a.dispatch_state = 'accepted'
      AND json_extract(a.payload_json, '$.origin') = 'client'
      AND json_extract(a.payload_json, '$.source.kind') = 'user'
      AND json_extract(a.admission_body_json, '$.typedBy.by') = 'host'
      AND json_extract(i.payload_json, '$.body.typedBy.by') = 'host'
      AND json_type(i.payload_json, '$.body.typedBy.deviceId') IS NULL
      AND json_type(i.payload_json, '$.body.from') IS NULL
      AND json_type(i.payload_json, '$.body.origin') IS NULL
      AND json_type(i.payload_json, '$.body.automationRun') IS NULL
      AND json_type(i.payload_json, '$.body.asker') IS NULL AS manual
  FROM journal_chat_state AS s
  JOIN journal_delivered_prompts AS p ON p.session_id = s.session_id AND p.epoch = s.epoch
  JOIN journal_items AS i ON i.session_id = p.session_id AND i.epoch = p.epoch AND i.item_id = p.item_id
  LEFT JOIN journal_submission_attempts AS a ON a.session_id = p.session_id AND a.epoch = p.epoch
    AND a.item_id = p.item_id AND a.current = 1
  WHERE s.session_id = ? AND s.workspace_id = ? AND s.retained_sequence = 0
    AND s.context_boundary = 0 AND s.history_origin_json IS NULL
  ORDER BY p.sequence %ORDER%, p.sequence_index %ORDER%, p.ordinal %ORDER%
  LIMIT 1
`

// The folder name is lowercase on disk, which matters on case-sensitive systems.
export function localDataDir({ env = process.env, platform = process.platform, home = homedir() } = {}) {
  if (env.ORCA_USER_DATA_PATH) return env.ORCA_USER_DATA_PATH
  if (platform === 'darwin') return join(home, 'Library', 'Application Support', 'orca')
  if (platform === 'linux') return join(env.XDG_CONFIG_HOME || join(home, '.config'), 'orca')
  if (platform === 'win32' && env.APPDATA) return join(env.APPDATA, 'orca')
  return ''
}

function readOnly(file, read) {
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    return read(db)
  } finally {
    db.close()
  }
}

export function verifyManualChat(session, chatId, { dataDir = localDataDir() } = {}) {
  const workspace = session.places[0]?.worktreeId
  if (!workspace?.startsWith('folder:') || !isAbsolute(dataDir)) throw new Error('binding')
  try {
    const promptId = readOnly(join(dataDir, 'agent-session-domain.db'), db => {
      // Both lookups must see the same journal snapshot.
      db.exec('BEGIN')
      const first = db.prepare(prompt.replaceAll('%ORDER%', 'ASC')).get(chatId, workspace)
      if (first?.manual !== 1) return null
      const current = db.prepare(prompt.replaceAll('%ORDER%', 'DESC')).get(chatId, workspace)
      return current?.manual === 1 ? current.itemId : null
    })
    if (typeof promptId !== 'string' || !promptId || promptId.length > 256) throw new Error('binding')
    const delegated = readOnly(join(dataDir, 'orchestration.db'), db => db.prepare(`
      SELECT NOT EXISTS (
        SELECT 1 FROM bot_conversation_acts_for
        WHERE session_id = ?
          AND json_array_length(acts_for) = 1
          AND json_extract(acts_for, '$[0].kind') = 'owner'
          AND triggered_by IS NULL AND list_holder IS NULL
      ) OR EXISTS (
        SELECT 1 FROM messages AS m
        JOIN bot_requests AS r ON r.message_id = m.id
        WHERE m.to_handle IN (?, ?)
      ) AS delegated
    `).get(chatId, chatId, 'orca_session_id:' + chatId)?.delegated)
    if (delegated !== 0) throw new Error('binding')
    return promptId
  } catch {
    throw new Error('binding')
  }
}
