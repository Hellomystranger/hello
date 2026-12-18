# API and WebSocket Reference

## HTTP

- `GET /api/health` - Backend health
- `GET /api/stats` - Actual connected, waiting, and active-room counts
- `POST /api/session` - Create or reuse an anonymous HttpOnly session
- `POST /api/admin/login` - Authenticate the moderation dashboard
- `GET /api/admin/dashboard` - Real moderation and application statistics

## Client events

`join_queue`, `cancel_search`, `send_message`, `typing_start`, `typing_stop`, `next_stranger`, `disconnect_chat`, `report_user`, `block_user`.

## Server events

`queue_joined`, `searching`, `match_found`, `receive_message`, `typing`, `partner_disconnected`, `chat_ended`, `report_submitted`, `error`.

All event payloads are validated at the server boundary. Private messages are not persisted.
