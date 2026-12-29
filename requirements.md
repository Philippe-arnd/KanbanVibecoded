# Software Requirements Specifications - Kanban Vibecodé v2.0

## 1. Introduction

The **Kanban Vibecodé** application (v2.0) is an intuitive task management tool, evolving towards a connected SaaS architecture, designed to help users organize their daily workload. It is distinguished by a clear separation between professional and personal tasks, dynamic temporal organization, and a retro "Neo-brutalism" aesthetic.

## 2. Functional Requirements

### 2.1 Authentication and Account Management

The system must secure access to user data.

- **FR-AUTH-01**: The user must be able to create an account via email and password.
- **FR-AUTH-02**: The system must validate password strength during registration (visual indicator).
- **FR-AUTH-03**: The user must be able to log in to an existing account.
- **FR-AUTH-04**: The user must be able to request a password reset if forgotten (email link).
- **FR-AUTH-05**: The logged-in user must be able to change their password via the interface.
- **FR-AUTH-06**: The user must be able to log out of their session.
- **FR-AUTH-07**: The user must be able to delete their account, with their password. Everything they own is deleted at once.

### 2.2 Task Management (CRUD)

The user must have full control over their tasks.

- **FR-TASK-01**: The user must be able to create a task quickly via an input field.
- **FR-TASK-02**: The task must be created by default in the "Today" column and associated with the active mode (Pro or Personal).
- **FR-TASK-03**: The user must be able to edit a task's title (in-place editing / double-click).
- **FR-TASK-04**: The user must be able to change a task's status (completed/not completed).
- **FR-TASK-05**: The user must be able to delete a task. There is no confirmation dialog: a toast offers Undo for a few seconds.
- **FR-TASK-06**: The user must be able to batch delete all completed tasks in a column ("Clean"), with the same Undo.

### 2.3 Organization and Visualization (Kanban)

The interface must allow for visual and temporal organization.

- **FR-BOARD-01**: The board must be divided into fixed temporal columns: _Today_, _Tomorrow_, _This Week_, _This Month_, _Later_.
- **FR-BOARD-02**: The user must be able to move tasks from one column to another via Drag & Drop.
- **FR-BOARD-03**: The user must be able to reorganize the order of tasks within the same column.
- **FR-BOARD-04**: Completed tasks must be visually separated from active tasks (at the bottom of the column, distinct style).

### 2.4 Life Modes (Pro / Personal)

The application must allow separating life contexts.

- **FR-MODE-01**: The system must handle two distinct contexts: "Pro" and "Personal".
- **FR-MODE-02**: The user must be able to switch between modes via a global switch.
- **FR-MODE-03**: The interface must filter displayed tasks to show only those corresponding to the active mode.
- **FR-MODE-04**: The interface must adapt its color theme according to the mode (e.g., Indigo for Pro, Emerald for Personal).

### 2.5 Intelligent Assistant (RetroAssistant)

- **FR-ASST-01**: A virtual assistant named **K-Liwy**, in "Pixel Art" style, must be present on the interface (Desktop version).
- **FR-ASST-02**: The assistant must analyze the context (time, number of tasks in progress/completed) to display relevant messages (encouragement, overload alerts, etc.).
- **FR-ASST-03**: The assistant must have interactive animations on hover.

### 2.6 Data Ownership

- **FR-DATA-01**: The user must be able to export the whole board as one readable file in a documented format, and import it into any instance without duplicates.
- **FR-DATA-02**: Deleted tasks must stay in a trash for 30 days and be restorable.
- **FR-DATA-03**: The user must see which app, script or agent changed their board in the last 90 days, and be able to undo its deletions.
- **FR-DATA-04**: The user must be able to mirror their board automatically to a place they control.

### 2.7 Openness

- **FR-API-01**: Everything the web app does with tasks must be possible through a documented, versioned API. Within a version, changes are additive only.
- **FR-API-02**: The user must be able to create and revoke personal tokens, read-only or read and write, with an expiry. A token never reaches the account.
- **FR-API-03**: An AI agent must be able to read and manage a board through MCP, with the same tokens and rules.
- **FR-API-04**: Anyone must be able to host the app without our infrastructure, a mail server or an account of ours.
- **FR-API-05**: An assistant must be connected without copying a token: sign in, choose read or write, allow; and be disconnected at once.
- **FR-API-06**: An assistant that can draw must show an interactive board, described by settings and never by generated code.

## 3. Non-Functional Requirements

### 3.1 User Interface (UI/UX)

- **NFR-UI-01**: The application must respect a "retro 90s computer" / "Windows 95 vibes" graphic charter (thick black borders, hard drop shadows, saturated pastel colors).
- **NFR-UI-02**: The application must be "Responsive Design" (adapted to mobile and wide screens).
- **NFR-UI-03**: Interactions (drag & drop, buttons) must provide immediate visual and tactile feedback ("Mechanical Components" with active, hover states).

### 3.2 Performance and Data

- **NFR-PERF-01**: Data must be persisted reliably in the backend (PostgreSQL).
- **NFR-PERF-02**: The application must maintain an optimistic local state for a feeling of immediate fluidity during user actions. A failed save is reported with an error toast.
- **NFR-PERF-03**: The application is an installable PWA; its shell loads offline (service worker).

### 3.3 Availability

- **NFR-AVAIL-01**: Deploys must not interrupt the service (rolling updates; database migrations stay backward-compatible).
- **NFR-AVAIL-02**: The database is backed up daily, on the server and off-site (S3).

### 3.4 Security

- **NFR-SEC-01**: Task data must be protected by security rules (RLS - Row Level Security) ensuring that only the creator can read or modify their tasks.
- **NFR-SEC-02**: Task titles and subtasks are encrypted at rest (AES-256-GCM, per-user keys derived from a server-side master key that never reaches the browser).

### 3.5 Privacy

- **NFR-PRIV-01**: Usage statistics must be anonymous: no account id, no task text, no cookie, no recording. A page says exactly what is collected and kept.
- **NFR-PRIV-02**: An instance without analytics settings must send nothing to anyone.

## 4. Technical Stack

- **Frontend**: React 19, Vite
- **Language**: JavaScript (JSX)
- **Styles**: Tailwind CSS 4
- **Backend**: Node.js, Express 5, PostgreSQL (Drizzle ORM, RLS), Better Auth
- **Hosting**: any Docker host: Compose, or the Dockerfile with a separate Postgres
- **Key Libraries**:
  - `@dnd-kit` (Drag & Drop)
  - `lucide-react` (Icons)
