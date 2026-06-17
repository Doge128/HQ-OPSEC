# HQ Project Instructions

## Model Setup (do this at start of every session)
1. Run `/model` → select Sonnet 4.6
2. Run `/effort` → select medium
3. For planning a new feature: open a second terminal and run:
   `claude --model claude-opus-4-6 "Plan the architecture for [feature]"`
   Then bring that plan back into the main session for Sonnet to build

## Workflow Rules
1. Before building any feature, produce a written plan first
2. Break every feature into small, testable chunks
3. Never modify the database schema without noting it in CHANGELOG.md
4. All new backend routes go in /backend/routes/
5. All new React components go in /frontend/src/components/
6. After completing each section, update PROGRESS.md

## Context Recovery (read this if starting a fresh session)
- Read PROGRESS.md first — do NOT rebuild anything already checked off
- Read existing files before writing new ones
- Check CHANGELOG.md for any database schema changes
- Resume from the last unchecked item in PROGRESS.md

## Project Stack
- Backend: FastAPI + SQLAlchemy + SQLite
- Frontend: React (functional components + hooks)
- Deployment: Docker Compose
- Dev machine: Fedora laptop
- Production: Raspberry Pi 400 at 192.168.50.117

## File Structure
- /backend → FastAPI app, routes, models, database
- /frontend → React app
- /docker-compose.yml
- /README.md
- /.env.example
- /PROGRESS.md → build checklist
- /CHANGELOG.md → schema + breaking changes

## Git Workflow
- Remote: https://github.com/Doge128/HQ.git
- Branch: main
- Commit after every completed feature with a descriptive message
- Commit format: "feat: description" for new features, "fix: description" for bugs
- Never commit .env files, API keys, or database files
- Run `git add . && git commit -m "message" && git push` after each build session
- Always check git status before starting work to see what changed
