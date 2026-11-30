# Astro Starter Kit: Minimal

```sh
npm create astro@latest -- --template minimal
```

> 🧑‍🚀 **Seasoned astronaut?** Delete this file. Have fun!

## 🚀 Project Structure

Inside of your Astro project, you'll see the following folders and files:

```text
/
├── public/
├── src/
│   └── pages/
│       └── index.astro
└── package.json
```

Astro looks for `.astro` or `.md` files in the `src/pages/` directory. Each page is exposed as a route based on its file name.

There's nothing special about `src/components/`, but that's where we like to put any Astro/React/Vue/Svelte/Preact components.

Any static assets, like images, can be placed in the `public/` directory.

## 🧞 Commands

All commands are run from the root of the project, from a terminal:

| Command                   | Action                                           |
| :------------------------ | :----------------------------------------------- |
| `npm install`             | Installs dependencies                            |
| `npm run dev`             | Starts local dev server at `localhost:4321`      |
| `npm run build`           | Build your production site to `./dist/`          |
| `npm run preview`         | Preview your build locally, before deploying     |
| `npm run astro ...`       | Run CLI commands like `astro add`, `astro check` |
| `npm run astro -- --help` | Get help using the Astro CLI                     |

## 👀 Want to learn more?

Feel free to check [our documentation](https://docs.astro.build) or jump into our [Discord server](https://astro.build/chat).

## Website regression checks

Run from the repository root:

```sh
npm test
```

This command builds the Astro site, then runs the dependency-free Node test suite. It checks generated routes, local links and assets, calculator arithmetic/history/error handling, standalone inline JavaScript syntax, and static learning-log structure. It also prints public/build asset sizes, byte-identical public-file groups, and external script/stylesheet hosts.

Browser end-to-end tests are defined in `tests/e2e/site.spec.mjs` and `playwright.config.mjs`. Playwright is intentionally not a project dependency yet. After the owner authorizes browser automation and browser installation, install it locally with `npm install --save-dev @playwright/test`, install Chromium with `npx playwright install chromium`, then run:

```sh
npm run test:e2e
```

The E2E command starts an Astro development server for the run and tests desktop and mobile Chromium flows, including navigation/history, mobile menus, KeyGuard pages, the calculator, learning-log interactions, 404, console errors, and viewport overflow. Do not describe E2E coverage as verified until this command has actually run and passed.
