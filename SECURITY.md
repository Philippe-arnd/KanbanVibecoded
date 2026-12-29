# Security

## Report a flaw

Please do not describe it in a public issue.

1. On GitHub, open the **Security** tab of this repository and choose **Report a vulnerability**. Only the maintainer sees the report.
2. If that button is missing, open an issue that only says you have a security report, without any detail. The maintainer will open a private channel.

Say what an attacker could do, and how to reproduce it. Test on your own instance and your own account, never on other people's data.

## What to expect

This project is maintained by one person, in their free time. There is no guaranteed delay and no bounty. Flaws that expose users' data come before everything else, fixes are published in a release, and you are credited if you wish.

## Supported version

Only the latest release gets fixes.

## Good to know

- Task titles are encrypted in the database with a key the server holds. This protects a stolen copy of the database, not a compromised server. It is not end-to-end encryption, and is not presented as such.
- If you host an instance: keep `TASKS_ENCRYPTION_KEY` and `BETTER_AUTH_SECRET` secret, and use HTTPS.
