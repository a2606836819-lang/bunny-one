## Development

When starting the dev server, use background mode:

```
astro dev --background
```

Manage the background server with `astro dev stop`, `astro dev status`, and `astro dev logs`.

## Documentation

Full documentation: https://docs.astro.build

Consult these guides before working on related tasks:

- [Adding pages, dynamic routes, or middleware](https://docs.astro.build/en/guides/routing/)
- [Working with Astro components](https://docs.astro.build/en/basics/astro-components/)
- [Using React, Vue, Svelte, or other framework components](https://docs.astro.build/en/guides/framework-components/)
- [Adding or managing content](https://docs.astro.build/en/guides/content-collections/)
- [Adding styles or using Tailwind](https://docs.astro.build/en/guides/styling/)
- [Supporting multiple languages](https://docs.astro.build/en/guides/internationalization/)

## Multi-agent collaboration and quality checks

- Before work, read this file and the relevant `PROJECT.md`, `TASKS.md`, `DECISIONS.md`, `CHANGELOG.md`, and audit/task records when present.
- Identify the work-order ID before making changes. Check `git status` and the active branch first; preserve uncommitted changes.
- Do not let multiple AI agents edit the same working directory concurrently. If another executor is modifying it, stop writing. Parallel work requires separate branches and worktrees.
- Do not change confirmed product requirements without the owner's approval.
- Run the relevant regression checks after changes. Use `npm test` for static/unit checks and `npm run test:e2e` only when Playwright and its browser are installed and browser operation is authorized.
- Never weaken, skip, or remove an assertion merely to make a test pass. Record failures with their cause and distinguish tests that passed, failed, or were not run.
- Do not claim browser tests passed if they were only authored or syntax-checked.
- Desktop operation, visible-browser interaction, browser automation, screenshots, and reading browser/session data require the owner's explicit authorization for that task. Respect any narrower restrictions in the current work order.
- After a completed task, update the changelog and relevant task/audit records, run checks, and report exact outcomes.
- Do not publish or deploy without the owner's approval.
