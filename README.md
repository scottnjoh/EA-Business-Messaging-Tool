# EA Business Messaging App

An internal, Slack-like business messaging app for the team.

## What it will do

- **Chat** in direct messages and groups
- **Audio calls**, one-to-one and group (no video)
- **File sharing**
- **Screen sharing** from computers
- **Groups / channels**

## Planned stack

| Piece | Choice |
|---|---|
| App code (written once) | React + TypeScript |
| Windows desktop app | Tauri |
| iOS and Android apps | Capacitor |
| Web hosting | Cloudflare Pages |
| Database, login, live chat | Supabase (PostgreSQL) |
| File storage | Cloudflare R2 |
| STUN / TURN | Cloudflare Realtime |
| Group calls and screen share (SFU) | LiveKit |
| Real-time media | WebRTC |

The full reasoning and cost breakdown is in the project plan PDF
(*EA Messaging App: Hosting, WebRTC and Cost Plan*, December 2026).

## Status

Design phase. The spec, screens and mockups must be approved before any
feature work starts. This repository is a scaffold only.

## Branches

- `main`: stable, reviewed code only
- `dev`: day-to-day work; changes reach `main` through pull requests
