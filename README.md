# TaskFlow Pro

A full-stack task manager for the authenticated app capstone. Build, edit, complete, search and delete tasks in your own private workspace.

**Live demo:** [Open TaskFlow Pro](https://taskflow-pro-jainam.onrender.com/). Create your own account to try it. The free hosting tier may take a moment to wake up after inactivity.

## Run it locally

1. Install [Node.js](https://nodejs.org/) 22 or later.
2. Clone this repository or download and extract the ZIP. Open the project folder in a terminal.
3. Run these commands from the directory that contains `package.json`:

```sh
npm ci
npm start
```

4. Open **http://127.0.0.1:5000** and choose **Create an account**. The app starts from a blank database. No API key, PostgreSQL installation or `.env` file is needed for local use.

TaskFlow uses [PGlite](https://pglite.dev/docs/) (embedded PostgreSQL) by default. Data is saved in `data/postgres/`; keep that directory if you want to keep your local users and tasks. Run one local server at a time. Use `npm run dev` to restart the server automatically when JavaScript changes. If port 5000 is busy, copy `.env.example` to `.env` and set `PORT=5001`.

## How it works

- **Frontend:** HTML, CSS and JavaScript, served by the same Express app as the API. Search and status filters work on the authenticated user's task list.
- **Database:** `server/schema.sql` creates the users, tasks and sessions tables on first start. Each task has an owner ID. Reads and every update or delete are constrained to the signed-in account.
- **Authentication:** bcrypt hashes passwords. The browser receives an opaque session token in an HTTP-only, SameSite cookie. Only a hash of the token is stored in the database; sign-out revokes the session. Production cookies require HTTPS. Auth requests are rate limited per client IP for this single-instance starter.
- **Data safety:** Credentials and local data are excluded from Git. Keep `DATABASE_URL` private.

| Endpoint | Purpose |
| --- | --- |
| `GET /api/health` | Server and database readiness |
| `POST /api/auth/register`, `POST /api/auth/login` | Create an account or sign in |
| `GET /api/auth/me`, `POST /api/auth/logout` | Session status and sign-out |
| `GET /api/tasks`, `POST /api/tasks` | List or create your tasks |
| `PUT /api/tasks/:id`, `PATCH /api/tasks/:id`, `DELETE /api/tasks/:id` | Edit details, set completion or remove your task |

Write requests use the `X-TaskFlow: 1` header; send JSON for requests with a body. `PATCH` accepts `{ "completed": true }` or `false`. A signed-out request to a task route returns 401; a missing task or a task owned by a different account returns 404.

## Verify before submitting

`npm test` exercises the real HTTP app through registration, password hashing, login, task changes, two-account separation, persistence after a restart, and logout. The tests use a disposable database, not your local task data.

Manual check: create a task in one account, open a private window, create a second account and confirm it starts with no tasks. Sign back into the first account and check that its task is still there.

## Deploy for the capstone

The live demo uses a free Node web service and a separate persistent PostgreSQL database. To deploy your own copy, one option is [Render for Express](https://render.com/docs/deploy-node-express-app) with [Neon PostgreSQL](https://neon.com/docs/connect/connect-from-any-app). Check the current [Render limits](https://render.com/docs/free) and [Neon plans](https://neon.com/pricing) before choosing a tier.

1. Push the extracted project files to a new **public** GitHub repository. Do not push `.env`, `data/` or `node_modules/`.
2. Create a hosted PostgreSQL database. Copy the provider's PostgreSQL connection string with its SSL settings into the host's private `DATABASE_URL` environment variable.
3. Create a [Render Blueprint](https://render.com/docs/infrastructure-as-code) from the repository to load the included `render.yaml`, or create a web service manually. For the Blueprint, enter `DATABASE_URL` when prompted. For a manual service, set the build command to `npm ci` and start command to `npm start`. Choose Node 22+ and set `NODE_ENV=production`. Keep the host's assigned `PORT`. If the service is behind one trusted reverse proxy (and only accessible through it), set `TRUST_PROXY_HOPS=1` for correct per-client IP rate limiting; otherwise follow the [Express proxy guidance](https://expressjs.com/en/5x/guide/behind-proxies/) for your host.
4. Configure the health check to `/api/health` if you create the service manually. After deployment, open its HTTPS URL in a private window and run the manual check above. Add the verified live URL to this README, then submit the repo and live links.

The deployed database starts empty; it will not copy your local test accounts or tasks. This starter does not include password resets, email verification or account recovery.
