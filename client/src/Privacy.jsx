import React from 'react'
import { Link } from 'react-router-dom'
import { analyticsConfigured } from './openlens.js'
import { SOURCE_URL, isHosted } from './source'

function Section({ title, children }) {
  return (
    <section className="space-y-3">
      <h2 className="text-xl font-black uppercase border-b-2 border-black pb-1">{title}</h2>
      {children}
    </section>
  )
}

const List = ({ children }) => <ul className="list-disc pl-6 space-y-2">{children}</ul>

// What the app really does, in plain words. Keep it in step with openlens.js
// (browser and server), auth.js, crypto.js and the backup schedule.
export function Privacy({
  hostname = window.location.hostname,
  analytics = analyticsConfigured,
} = {}) {
  const hosted = isHosted(hostname)
  return (
    <div className="min-h-screen bg-[#586A7A] font-mono text-black p-4 md:p-8">
      <main className="max-w-3xl mx-auto bg-[#E0EBDD] border-2 border-black shadow-[8px_8px_0px_black]">
        <div className="border-b-2 border-black bg-[#89CFF0] p-4 flex items-center justify-between gap-4">
          <h1 className="text-2xl font-black uppercase">Privacy</h1>
          <Link to="/" className="font-bold underline">
            Back
          </Link>
        </div>
        <div className="p-6 md:p-10 space-y-10 leading-relaxed">
          <Section title="In short">
            <List>
              <li>Your tasks are yours: export them at any time from Settings, Your data.</li>
              <li>No advertising, and nothing is sold or shared for marketing.</li>
              <li>Usage statistics are anonymous, for everyone.</li>
            </List>
          </Section>

          <Section title="What is stored">
            <List>
              <li>
                <strong>Your account:</strong> your email address, a name made from it, and your
                password in hashed form.
              </li>
              <li>
                <strong>Your sign-ins:</strong> for each open session, its dates, IP address and
                browser name.
              </li>
              <li>
                <strong>Your tasks:</strong> titles, subtasks, column, board, order, and dates.
              </li>
              <li>
                <strong>Your API tokens</strong>, if you make any, in hashed form, and an activity
                log: when, by which app or token, which action. Never a title.
              </li>
              <li>
                <strong>The applications you connect</strong>, such as an AI assistant: which one,
                and what you allowed. It then receives the tasks it asks for, under its own privacy
                rules, until you disconnect it.
              </li>
              <li>
                <strong>In your browser:</strong> the sign-in cookies, which board you last opened,
                and the app&apos;s own files so that it opens offline. Nothing for tracking.
              </li>
            </List>
          </Section>

          <Section title="Who can read your tasks">
            <List>
              <li>
                Task and subtask titles are encrypted in the database and its backups. This protects
                them if a copy is stolen.
              </li>
              <li>
                The server holds the key and uses it to run the app. Whoever hosts an instance could
                therefore technically read them: this is <strong>not</strong> end-to-end encryption.
              </li>
              <li>
                {hosted
                  ? 'On this instance, the maintainer commits not to use the key to read anyone’s content. No admin page, script or log shows it.'
                  : 'The app has no admin page, script or log that shows them. Any further commitment is up to the person who hosts this instance.'}
              </li>
            </List>
          </Section>

          <Section title="Usage statistics">
            {analytics ? (
              <>
                <p>
                  To see which features are useful and what breaks, the app sends events such as
                  “task created”, pages opened, errors and loading times to OpenLens, an open-source
                  tool{hosted && ' that the maintainer hosts'}.
                </p>
                <List>
                  <li>No account id, email, name or task text.</li>
                  <li>No cookie, nothing kept in your browser, no screen recording.</li>
                  <li>
                    Your IP address and browser are used on arrival to find the country, the type of
                    device, and an identifier that changes every day. The address is then dropped,
                    so visits cannot be linked from one day to the next.
                  </li>
                  <li>Events are kept 400 days. Totals, where no one appears, are kept longer.</li>
                  <li>
                    <strong>To object:</strong> turn on “Do Not Track” or “Global Privacy Control”
                    in your browser. Nothing is sent then.
                  </li>
                </List>
              </>
            ) : (
              <p>This instance collects none.</p>
            )}
          </Section>

          <Section title="How long, and where">
            {hosted ? (
              <List>
                <li>
                  Your account and tasks are kept until you delete them. A deleted task stays 30
                  days in the trash, and the activity log 90 days.
                </li>
                <li>
                  The database is copied every night. The last 14 copies stay on the server, and
                  copies are also sent to object storage at Scaleway. Those have no automatic end
                  date today, so deleted data can remain in them.
                </li>
                <li>Emails (confirmation, password reset) go through an email provider.</li>
              </List>
            ) : (
              <p>
                This depends on the person who hosts this instance: ask them about backups, location
                and email.
              </p>
            )}
          </Section>

          <Section title="Your choices">
            <List>
              <li>
                <strong>Take your data:</strong> Settings, Your data, Export my board.
              </li>
              <li>
                <strong>Leave:</strong> Settings, Your data, Delete my account. Everything you own
                goes at once: account, tasks, trash, tokens, activity, sign-ins.
              </li>
              <li>
                <strong>Check for yourself:</strong> the{' '}
                <a href={SOURCE_URL} className="underline font-bold" rel="noopener noreferrer">
                  source code
                </a>{' '}
                is public.
              </li>
              <li>
                <strong>Ask a question:</strong>{' '}
                {hosted ? (
                  <>
                    open an{' '}
                    <a
                      href={`${SOURCE_URL}/issues`}
                      className="underline font-bold"
                      rel="noopener noreferrer"
                    >
                      issue
                    </a>
                    . It is public: leave out personal details.
                  </>
                ) : (
                  'contact the person who hosts this instance.'
                )}
              </li>
            </List>
          </Section>
        </div>
      </main>
    </div>
  )
}
